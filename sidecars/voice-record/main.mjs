import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const POLL_INTERVAL_MS = 2000;

let lastStatusKey = '';
function logStatus(key, message) {
  if (key === lastStatusKey) return;
  lastStatusKey = key;
  try {
    process.stdout.write(`[${new Date().toISOString()}] [voice-record] ${message}\n`);
  } catch {}
}

function isRemoteSshEnvironment(env = process.env, platform = process.platform) {
  if (platform === 'win32') return false;
  if (env.WSL_DISTRO_NAME || env.WSL_INTEROP) return false;
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return false;
  return Boolean(
    env.ANTIGRAVITY_VSCODE_HOST === '1' ||
    env.SSH_CONNECTION ||
    env.SSH_CLIENT ||
    env.SSH_TTY
  );
}

function resolveDevToolsPortFiles(env = process.env, platform = process.platform, home = homedir()) {
  const candidates = [];
  if (env.ANTIGRAVITY_CDP_PORT_FILE) candidates.push(env.ANTIGRAVITY_CDP_PORT_FILE);
  if (env.AGY_BROWSER_ACTIVE_PORT_FILE) candidates.push(env.AGY_BROWSER_ACTIVE_PORT_FILE);

  const pathMod = platform === 'win32' ? win32 : posix;
  if (env.ANTIGRAVITY_USER_DATA_DIR) {
    candidates.push(pathMod.join(env.ANTIGRAVITY_USER_DATA_DIR, 'DevToolsActivePort'));
  }

  const appNames = ['Antigravity', 'Antigravity - Insiders'];
  for (const appName of appNames) {
    if (platform === 'win32') {
      const base = env.APPDATA || pathMod.join(home, 'AppData', 'Roaming');
      candidates.push(pathMod.join(base, appName, 'DevToolsActivePort'));
    } else if (platform === 'darwin') {
      candidates.push(pathMod.join(home, 'Library', 'Application Support', appName, 'DevToolsActivePort'));
    } else {
      const base = env.XDG_CONFIG_HOME || pathMod.join(home, '.config');
      candidates.push(pathMod.join(base, appName, 'DevToolsActivePort'));
    }
  }

  return [...new Set(candidates)];
}

function readActiveDevToolsPort(portFiles) {
  for (const file of portFiles) {
    if (!existsSync(file)) continue;
    try {
      const text = readFileSync(file, 'utf8');
      const port = Number(text.split(/\r?\n/)[0]?.trim());
      if (Number.isInteger(port) && port >= 1 && port <= 65535) {
        return { port, file };
      }
    } catch {}
  }
  return null;
}

function isAntigravityPageTarget(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  if (!target.url || typeof target.url !== 'string') return false;
  try {
    const u = new URL(target.url);
    if (u.username || u.password) return false;
    if (!['http:', 'https:'].includes(u.protocol)) return false;
    return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

const CLIENT_PATH = join(__dirname, 'client.js');
let cachedBundle = null;
let cachedMtimeMs = -1;

function loadClientBundle() {
  try {
    const mtimeMs = statSync(CLIENT_PATH).mtimeMs;
    if (cachedBundle && mtimeMs === cachedMtimeMs) return cachedBundle;
    const raw = readFileSync(CLIENT_PATH, 'utf8');
    const hash = createHash('sha256').update(raw).digest('hex').slice(0, 16);
    const source = raw.replaceAll('__PTMOD_VOICE_RECORD_HASH__', hash);
    cachedBundle = { hash, source };
    cachedMtimeMs = mtimeMs;
  } catch {
    if (cachedBundle) return cachedBundle;
    throw new Error('Failed to load client.js');
  }
  return cachedBundle;
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    let seq = 0;

    const timer = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('CDP connect timeout'));
    }, 4000);

    const cleanupPending = () => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP closed'));
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('CDP socket error'));
    });
    socket.addEventListener('close', cleanupPending);
    socket.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      const p = pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
      else p.resolve(msg.result);
    });
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        socket,
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP not open'));
          return new Promise((res, rej) => {
            const id = ++seq;
            const t = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timeout`));
            }, 10000);
            pending.set(id, { resolve: res, reject: rej, timer: t });
            socket.send(JSON.stringify({ id, method, params }));
          });
        }
      });
    });
  });
}

async function main() {
  // On headless remote SSH servers, the UI runs on the user's local desktop client,
  // so stay idle without touching CDP (hooks.json still handles remote Stop cleanup).
  if (isRemoteSshEnvironment()) {
    logStatus('remote-ssh', 'Running in headless SSH environment; sidecar idle (Stop cleanup hook active).');
    setInterval(() => {}, 60 * 60 * 1000);
    return;
  }

  const portFiles = resolveDevToolsPortFiles();
  let currentBundle = loadClientBundle();
  const clients = new Map();
  let stopped = false;
  let polling = false;
  let portMissingSince = 0;

  async function attachTarget(target) {
    currentBundle = loadClientBundle();
    const client = await connectCdp(target.webSocketDebuggerUrl);
    client.endpoint = target.webSocketDebuggerUrl;
    client.origin = new URL(target.url).origin;
    client.socket.addEventListener('close', () => {
      if (clients.get(target.id) === client) clients.delete(target.id);
    });
    clients.set(target.id, client);

    await client.send('Page.enable');
    const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: currentBundle.source });
    client.scriptId = installed?.identifier || null;
    client.bundleHash = currentBundle.hash;
    await client.send('Runtime.evaluate', { expression: currentBundle.source });
  }

  async function poll() {
    if (stopped || polling) return;
    polling = true;
    try {
      currentBundle = loadClientBundle();
      const activePort = readActiveDevToolsPort(portFiles);
      if (!activePort) {
        if (!portMissingSince) portMissingSince = Date.now();
        if (Date.now() - portMissingSince > 8000) {
          logStatus(
            'no-port-file',
            'DevToolsActivePort not found. If Antigravity just updated, relaunch with --remote-debugging-port=0 (or via Powertools / install script).'
          );
        }
        return;
      }

      let res;
      try {
        res = await fetch(`http://127.0.0.1:${activePort.port}/json/list`, { signal: AbortSignal.timeout(4000) });
      } catch {
        if (!portMissingSince) portMissingSince = Date.now();
        if (Date.now() - portMissingSince > 8000) {
          logStatus(
            `stale-port-${activePort.port}`,
            `CDP port ${activePort.port} unreachable (stale after AGY update/restart?). Relaunch Antigravity with --remote-debugging-port=0.`
          );
        }
        return;
      }

      if (!res.ok) return;
      portMissingSince = 0;

      const targets = await res.json();
      if (!Array.isArray(targets)) return;

      const pages = targets.filter(isAntigravityPageTarget);
      const aliveIds = new Set(pages.map(p => p.id));

      for (const [id, client] of clients.entries()) {
        if (!aliveIds.has(id)) {
          try { client.socket.close(); } catch {}
          clients.delete(id);
        }
      }

      if (pages.length === 0) {
        logStatus('no-pages', `Connected to CDP port ${activePort.port}, waiting for Antigravity UI window.`);
        return;
      }

      for (const target of pages) {
        let client = clients.get(target.id);
        try {
          if (client && (client.endpoint !== target.webSocketDebuggerUrl || client.origin !== new URL(target.url).origin)) {
            try { client.socket.close(); } catch {}
            clients.delete(target.id);
            client = null;
          }
          if (!client) {
            await attachTarget(target);
          } else {
            if (client.bundleHash !== currentBundle.hash) {
              if (client.scriptId) {
                await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId }).catch(() => {});
              }
              const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: currentBundle.source });
              client.scriptId = installed?.identifier || null;
              client.bundleHash = currentBundle.hash;
            }
            const check = await client.send('Runtime.evaluate', {
              expression: `globalThis.__ptmodVoiceRecord?.hash === ${JSON.stringify(currentBundle.hash)} && globalThis.__ptmodVoiceRecord?.active === true`,
              returnByValue: true
            });
            if (check?.result?.value !== true) {
              await client.send('Runtime.evaluate', { expression: currentBundle.source });
            }
          }
        } catch {
          const dead = clients.get(target.id);
          if (dead) {
            try { dead.socket.close(); } catch {}
            clients.delete(target.id);
          }
        }
      }

      if (clients.size > 0) {
        logStatus(`attached-${clients.size}-${currentBundle.hash}`, `Attached to ${clients.size} Antigravity window(s) (bundle ${currentBundle.hash}).`);
      }
    } catch {
      // DevTools port may be unavailable while Antigravity is restarting; retry on next poll.
    } finally {
      polling = false;
    }
  }

  const shutdown = async () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    await Promise.allSettled(
      [...clients.values()].map(async client => {
        try {
          await client.send('Runtime.evaluate', { expression: 'globalThis.__ptmodVoiceRecord?.dispose?.()' });
        } catch {}
        try { client.socket.close(); } catch {}
      })
    );
    process.exit(0);
  };

  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });

  void poll();
  const timer = setInterval(() => { void poll(); }, POLL_INTERVAL_MS);
}

main().catch(err => {
  try {
    process.stderr.write(`[voice-record] Fatal error: ${err?.message || err}\n`);
  } catch {}
  process.exit(1);
});
