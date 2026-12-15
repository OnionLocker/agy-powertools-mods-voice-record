import { closeSync, existsSync, openSync, readdirSync, readSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const MARKER = Buffer.from('AGY_VOICE_EPHEMERAL', 'ascii');
const TAIL_BYTES = 256;

function isEphemeralVoiceWav(filePath) {
  let fd = -1;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size < 44) return false;
    const len = Math.min(TAIL_BYTES, st.size);
    const buf = Buffer.alloc(len);
    fd = openSync(filePath, 'r');
    const read = readSync(fd, buf, 0, len, st.size - len);
    return read > 0 && buf.subarray(0, read).includes(MARKER);
  } catch {
    return false;
  } finally {
    if (fd !== -1) {
      try { closeSync(fd); } catch {}
    }
  }
}

async function readStdinJson() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

async function main() {
  const input = await readStdinJson();
  const artifactDir = typeof input?.artifactDirectoryPath === 'string' ? input.artifactDirectoryPath.trim() : '';
  if (artifactDir) {
    const uploadDir = join(artifactDir, '.user_uploaded');
    if (existsSync(uploadDir)) {
      let entries = [];
      try { entries = readdirSync(uploadDir, { withFileTypes: true }); } catch {}
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.wav')) continue;
        const fullPath = join(uploadDir, entry.name);
        if (isEphemeralVoiceWav(fullPath)) {
          try { unlinkSync(fullPath); } catch {}
        }
      }
    }
  }
  process.stdout.write('{}\n');
}

main().catch(() => {
  try { process.stdout.write('{}\n'); } catch {}
});
