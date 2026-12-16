(() => {
  const BUNDLE_HASH = '__PTMOD_VOICE_RECORD_HASH__';
  if (window !== window.top) return;
  if (globalThis.__ptmodVoiceRecord?.hash === BUNDLE_HASH && globalThis.__ptmodVoiceRecord?.active) return;
  try { globalThis.__ptmodVoiceRecord?.dispose?.(); } catch {}

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ATTR_ROOT = 'data-ptmod-voice-record';
  const TARGET_SAMPLE_RATE = 16000;
  const MAX_RECORD_SECONDS = 600; // ~19.2 MB @ 16kHz mono 16-bit PCM (under 20 MB media limit)
  const EPHEMERAL_MARKER = 'AGY_VOICE_EPHEMERAL\0'; // 20 bytes (even aligned for RIFF)

  let disposed = false;
  let activeSession = null; // { card, slot, stream, audioCtx, source, processor, gain, chunks, sampleRate, startedAt, timerId, levelEl, timeEl }
  let rafSync = 0;
  let pollTimer = 0;
  let observer = null;
  const abortCtrl = new AbortController();

  const isZh = () => {
    const ptLang = (globalThis.__agyPowertools?.settings?.language || '').toLowerCase();
    if (ptLang) return ptLang.startsWith('zh');
    const docLang = (document.documentElement?.lang || '').toLowerCase();
    if (docLang && docLang !== 'en' && !docLang.startsWith('en-')) return docLang.startsWith('zh');
    return (navigator.language || '').toLowerCase().startsWith('zh');
  };
  const t = (zh, en) => (isZh() ? zh : en);

  function svgEl(tag, attrs = {}, children = []) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    for (const child of children) el.appendChild(child);
    return el;
  }

  function makeIdleIcon() {
    return svgEl('svg', {
      width: '16',
      height: '16',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.9',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }, [
      svgEl('path', { d: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z' }),
      svgEl('path', { d: 'M18 10v1a6 6 0 0 1-12 0v-1' }),
      svgEl('path', { d: 'M12 17v4' }),
      svgEl('path', { d: 'M8.5 21h7' }),
      svgEl('circle', { cx: '19.5', cy: '5', r: '3', fill: '#ef4444', stroke: 'none' })
    ]);
  }

  function makeSendIcon() {
    return svgEl('svg', {
      width: '13',
      height: '13',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.3',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }, [
      svgEl('path', { d: 'M12 19V5' }),
      svgEl('path', { d: 'm5 12 7-7 7 7' })
    ]);
  }

  function makeCloseIcon() {
    return svgEl('svg', {
      width: '12',
      height: '12',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2.2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }, [
      svgEl('path', { d: 'M18 6 6 18' }),
      svgEl('path', { d: 'm6 6 12 12' })
    ]);
  }

  function injectStyle() {
    const existing = document.querySelector('style[data-ptmod-voice-record-style]');
    if (existing) existing.remove();
    const style = document.createElement('style');
    style.setAttribute('data-ptmod-voice-record-style', BUNDLE_HASH);
    style.textContent = `
      .ptmod-voice-record-slot {
        position: relative;
        display: inline-flex;
        align-items: center;
        flex: none;
        vertical-align: middle;
      }
      .ptmod-voice-record-btn {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 28px;
        height: 28px;
        padding: 0;
        border: 0;
        border-radius: 9999px;
        background: transparent;
        color: var(--muted-foreground, #71717a);
        cursor: pointer;
        transition: background-color 140ms ease, color 140ms ease, transform 100ms ease;
        outline: none;
      }
      .ptmod-voice-record-btn:hover,
      .ptmod-voice-record-btn:focus-visible {
        background: var(--secondary, rgba(127, 127, 127, 0.14));
        color: var(--foreground, #18181b);
      }
      .ptmod-voice-record-btn:active {
        transform: scale(0.94);
      }
      .ptmod-voice-record-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 28px;
        padding: 0 4px 0 8px;
        border-radius: 9999px;
        border: 1px solid color-mix(in srgb, #ef4444 45%, var(--border, transparent));
        background: color-mix(in srgb, #ef4444 10%, var(--background, #ffffff));
        color: var(--foreground, #18181b);
        font-size: 12px;
        line-height: 1;
        box-sizing: border-box;
      }
      .ptmod-voice-record-stop {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 22px;
        padding: 0 4px;
        border: 0;
        border-radius: 9999px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        outline: none;
      }
      .ptmod-voice-record-stop:hover {
        background: color-mix(in srgb, #ef4444 14%, transparent);
      }
      .ptmod-voice-record-dot {
        width: 8px;
        height: 8px;
        border-radius: 9999px;
        background: #ef4444;
        flex: none;
        box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.45);
        transition: transform 90ms ease;
      }
      .ptmod-voice-record-action {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        padding: 0;
        border: 0;
        border-radius: 9999px;
        cursor: pointer;
        outline: none;
        transition: background-color 120ms ease, opacity 120ms ease;
      }
      .ptmod-voice-record-send {
        background: var(--primary, #2563eb);
        color: #ffffff;
      }
      .ptmod-voice-record-send:hover {
        opacity: 0.9;
      }
      .ptmod-voice-record-cancel {
        background: transparent;
        color: var(--muted-foreground, #71717a);
      }
      .ptmod-voice-record-cancel:hover {
        background: var(--secondary, rgba(127, 127, 127, 0.16));
        color: var(--foreground, #18181b);
      }
      .ptmod-voice-record-toast {
        position: absolute;
        bottom: calc(100% + 8px);
        right: 0;
        z-index: 9999;
        padding: 5px 10px;
        border-radius: 8px;
        border: 1px solid var(--border, rgba(127, 127, 127, 0.25));
        background: var(--popover, var(--background, #ffffff));
        color: var(--foreground, #18181b);
        font-size: 12px;
        line-height: 1.35;
        white-space: nowrap;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
        pointer-events: none;
        opacity: 0;
        transform: translateY(4px);
        transition: opacity 140ms ease, transform 140ms ease;
      }
      .ptmod-voice-record-toast[data-visible="true"] {
        opacity: 1;
        transform: translateY(0);
      }
      .ptmod-voice-record-toast[data-tone="error"] {
        border-color: color-mix(in srgb, #ef4444 55%, var(--border, transparent));
        color: #ef4444;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function showToast(slot, message, tone = 'info', durationMs = 2600) {
    if (!slot || !slot.isConnected) return;
    let toast = slot.querySelector('.ptmod-voice-record-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'ptmod-voice-record-toast';
      toast.setAttribute('role', 'status');
      slot.appendChild(toast);
    }
    if (toast._hideTimer) clearTimeout(toast._hideTimer);
    toast.textContent = message;
    toast.setAttribute('data-tone', tone);
    toast.setAttribute('data-visible', 'true');
    toast._hideTimer = setTimeout(() => {
      toast.setAttribute('data-visible', 'false');
    }, durationMs);
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, '0')}`;
  }

  function downsampleFloat32(chunks, inputRate, targetRate) {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    if (totalLen === 0) return new Float32Array(0);

    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }

    if (!inputRate || inputRate === targetRate) return merged;
    const ratio = inputRate / targetRate;
    const outLen = Math.max(1, Math.round(totalLen / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = merged[Math.min(idx, totalLen - 1)];
      const b = merged[Math.min(idx + 1, totalLen - 1)];
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function encodeWavWithMarker(samples, sampleRate) {
    const dataBytes = samples.length * 2;
    const markerBytes = EPHEMERAL_MARKER.length; // 20 (even)
    const icmtSubchunkSize = 8 + markerBytes; // 28
    const listPayloadSize = 4 + icmtSubchunkSize; // 32 ('INFO' + ICMT)
    const listTotalSize = 8 + listPayloadSize; // 40
    const totalSize = 44 + dataBytes + listTotalSize;

    const buffer = new ArrayBuffer(totalSize);
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);

    const writeAscii = (pos, str) => {
      for (let i = 0; i < str.length; i++) bytes[pos + i] = str.charCodeAt(i);
    };

    writeAscii(0, 'RIFF');
    view.setUint32(4, totalSize - 8, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true); // block align
    view.setUint16(34, 16, true); // bits per sample
    writeAscii(36, 'data');
    view.setUint32(40, dataBytes, true);

    let pos = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      pos += 2;
    }

    // Standard RIFF LIST/INFO/ICMT metadata chunk so our Stop hook surgically identifies
    // and deletes only ephemeral recordings made by this plugin.
    writeAscii(pos, 'LIST');
    view.setUint32(pos + 4, listPayloadSize, true);
    writeAscii(pos + 8, 'INFO');
    writeAscii(pos + 12, 'ICMT');
    view.setUint32(pos + 16, markerBytes, true);
    writeAscii(pos + 20, EPHEMERAL_MARKER);

    return buffer;
  }

  function findFiberAttachFiles(card) {
    const input = card?.querySelector?.('[data-testid="agent-input-box"], [aria-label="Message input"], [data-agy-original-aria-label="Message input"], [contenteditable="true"]') || card;
    if (!input) return null;
    const fiberKey = Object.keys(input).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    if (!fiberKey) return null;
    let cur = input[fiberKey];
    let guard = 0;
    while (cur && guard++ < 140) {
      const props = cur.memoizedProps;
      const val = props?.value;
      const box = val?.inputBoxRef?.current || props?.inputBoxRef?.current;
      if (box && typeof box.attachFiles === 'function') return box;
      for (const fnKey of ['attachFiles', 'onAttachFiles', 'addAttachments', 'onFilesAdded']) {
        if (typeof props?.[fnKey] === 'function') {
          return { attachFiles: files => props[fnKey](files) };
        }
        if (typeof val?.[fnKey] === 'function') {
          return { attachFiles: files => val[fnKey](files) };
        }
      }
      cur = cur.return;
    }
    return null;
  }

  function tryAttachViaFileInput(file, card) {
    const scope = card?.closest?.('[data-testid="agent-input-box"]') || card;
    if (!scope) return false;
    const inputs = [...scope.querySelectorAll('input[type="file"]')];
    for (const fileInput of inputs) {
      const accept = (fileInput.getAttribute('accept') || '').toLowerCase();
      if (accept && !accept.includes('audio') && !accept.includes('wav') && !accept.includes('*/*') && !accept.includes('*')) {
        continue;
      }
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch {}
    }
    return false;
  }

  async function attachAudioToComposer(file, card) {
    // 1) Reuse Powertools' native adapter if present
    try {
      const adapter = globalThis.__agyNativeAdapter;
      if (adapter && typeof adapter.attachFilesToComposer === 'function') {
        const res = await adapter.attachFilesToComposer([file], card);
        if (res?.ok) return true;
      }
    } catch {}

    // 2) Direct React Fiber lookup (works even if Powertools native adapter is disabled)
    try {
      const box = findFiberAttachFiles(card);
      if (box && typeof box.attachFiles === 'function') {
        await box.attachFiles([file]);
        box.lexicalRef?.current?.focus?.();
        return true;
      }
    } catch {}

    // 3) Hidden <input type="file"> fallback inside the composer
    if (typeof DataTransfer === 'function' && tryAttachViaFileInput(file, card)) {
      return true;
    }

    // 4) Synthetic DragEvent / ClipboardEvent fallback
    const target = card?.querySelector?.('[data-testid="agent-input-box"], [contenteditable="true"]') || card;
    if (target && typeof DataTransfer === 'function') {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        if (typeof DragEvent === 'function') {
          target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
          const dropEv = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
          target.dispatchEvent(dropEv);
          if (dropEv.defaultPrevented) return true;
        }
        if (typeof ClipboardEvent === 'function') {
          const pasteEv = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
          target.dispatchEvent(pasteEv);
          if (pasteEv.defaultPrevented) return true;
        }
      } catch {}
    }
    return false;
  }

  function findComposerFooterScope(card) {
    const explicit = card.querySelector('.agy-composer-footer');
    if (explicit) return explicit;
    // Fallback if AGY renames .agy-composer-footer: locate the flex row containing known composer triggers
    const anchor = card.querySelector('[data-testid="voice-start-button"], [data-testid="permissions-selector-trigger"], [data-testid="model-selector-trigger"], [data-testid="add-context-button"]');
    if (anchor) {
      let cur = anchor.parentElement;
      for (let depth = 0; depth < 6 && cur && cur !== card; depth++) {
        const btns = cur.querySelectorAll('button');
        if (btns.length >= 2) {
          const cs = getComputedStyle(cur);
          if (cs.display.includes('flex') && (!cs.flexDirection || cs.flexDirection === 'row')) {
            return cur;
          }
        }
        cur = cur.parentElement;
      }
    }
    return card;
  }

  function getNativeFooterButtons(card) {
    const scope = findComposerFooterScope(card);
    return [...scope.querySelectorAll('button')].filter(btn =>
      btn
      && btn.parentElement
      && !btn.closest(`[${ATTR_ROOT}]`)
      && !btn.closest('[data-agy-powertools-root], [data-agy-beta-root]')
      && !btn.closest('[contenteditable="true"]')
      && !btn.closest('[role="menu"], [role="listbox"], [role="dialog"]')
    );
  }

  function isDictationButton(btn) {
    const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
    if (
      testId === 'voice-start-button'
      || testId === 'input-cancel-button'
      || testId === 'model-selector-trigger'
      || testId === 'permissions-selector-trigger'
      || testId === 'add-context-button'
    ) return false;
    const textSig = [
      btn.getAttribute('aria-label'),
      btn.getAttribute('data-agy-original-aria-label'),
      btn.getAttribute('title'),
      testId
    ].filter(Boolean).join(' ');
    return /record\s*voice|voice\s*memo|dictat|录制语音|语音输入|语音转文字|听写|voice\s*input|speech/i.test(textSig);
  }

  function findDictationButton(card) {
    const buttons = getNativeFooterButtons(card);
    if (!buttons.length) return null;

    const byLabel = buttons.find(isDictationButton);
    if (byLabel) return byLabel;

    // Structural fallback: in Antigravity's composer footer right cluster, the rightmost button
    // is Send / Stop / Voice Live, and immediately to its left is the icon-only dictation mic button.
    const cardRect = card.getBoundingClientRect();
    const rightHalfX = cardRect.left + cardRect.width * 0.45;
    for (let i = buttons.length - 2; i >= 0; i--) {
      const btn = buttons[i];
      const testId = btn.getAttribute('data-testid') || '';
      if (testId === 'model-selector-trigger' || testId === 'voice-start-button' || testId === 'input-cancel-button') continue;
      if ((btn.textContent || '').trim() !== '') continue;
      if (!btn.querySelector('svg')) continue;
      const r = btn.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.left >= rightHalfX) return btn;
    }
    return null;
  }

  function isDropdownOrModeButton(btn) {
    if (!btn) return true;
    if (btn.hasAttribute('aria-haspopup') || btn.hasAttribute('aria-expanded')) return true;
    const role = (btn.getAttribute('role') || '').toLowerCase();
    if (role === 'combobox' || role === 'menuitem') return true;
    const text = (btn.textContent || '').trim();
    if (text.length > 0) return true;
    return false;
  }

  function isExplicitSendButton(btn) {
    if (!btn || isDropdownOrModeButton(btn)) return false;
    const sig = [
      btn.getAttribute('data-testid'),
      btn.getAttribute('aria-label'),
      btn.getAttribute('data-agy-original-aria-label'),
      btn.getAttribute('title')
    ].filter(Boolean).join(' ');
    return /\b(?:send|submit)\b|发送/i.test(sig);
  }

  function findSendButton(card) {
    const buttons = getNativeFooterButtons(card);
    if (!buttons.length) return null;
    const dictation = findDictationButton(card);

    const isValidSend = btn => {
      if (!btn || btn === dictation) return false;
      if (isDropdownOrModeButton(btn)) return false;
      const testId = (btn.getAttribute('data-testid') || '').toLowerCase();
      if (testId === 'voice-start-button' || testId === 'input-cancel-button' || testId === 'model-selector-trigger') return false;
      if (btn.closest('[data-testid="voice-live-pill"]')) return false;
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
      const r = btn.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const explicit = buttons.find(btn => isExplicitSendButton(btn) && isValidSend(btn));
    if (explicit) return explicit;

    // Only consider the strictly rightmost button in the composer footer, never walking
    // leftward into mode/permission triggers like Turbo.
    const rightmost = buttons[buttons.length - 1];
    const cardRect = card.getBoundingClientRect();
    if (isValidSend(rightmost) && rightmost.getBoundingClientRect().left >= cardRect.left + cardRect.width * 0.65) {
      return rightmost;
    }
    return null;
  }

  async function waitAndClickSend(card) {
    const deadline = Date.now() + 1800;
    while (Date.now() < deadline && !disposed) {
      const sendBtn = findSendButton(card);
      if (sendBtn) {
        sendBtn.click();
        return true;
      }
      await new Promise(r => setTimeout(r, 60));
    }
    return false;
  }

  function isolatePointerEvents(el) {
    const stop = e => { e.stopPropagation(); };
    el.addEventListener('pointerdown', stop);
    el.addEventListener('mousedown', stop);
  }

  function renderIdleSlot(slot, card) {
    slot.replaceChildren();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ptmod-voice-record-btn';
    btn.setAttribute(ATTR_ROOT, 'button');
    const label = t('录制原声发给 Gemini（用完即删 · Alt+Shift+R）', 'Record raw audio for Gemini (auto-deleted · Alt+Shift+R)');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
    btn.appendChild(makeIdleIcon());
    isolatePointerEvents(btn);
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      void startRecording(card, slot);
    });
    slot.appendChild(btn);
  }

  function renderRecordingSlot(slot, session) {
    slot.replaceChildren();
    const pill = document.createElement('div');
    pill.className = 'ptmod-voice-record-pill';
    pill.setAttribute(ATTR_ROOT, 'pill');
    isolatePointerEvents(pill);

    const stopBtn = document.createElement('button');
    stopBtn.type = 'button';
    stopBtn.className = 'ptmod-voice-record-stop';
    stopBtn.setAttribute('title', t('点击停止并附加到输入框', 'Stop and attach WAV to composer'));
    stopBtn.setAttribute('aria-label', t('停止录音并附加', 'Stop recording and attach'));

    const dot = document.createElement('span');
    dot.className = 'ptmod-voice-record-dot';
    const timeEl = document.createElement('span');
    timeEl.textContent = '0:00';
    stopBtn.append(dot, timeEl);
    isolatePointerEvents(stopBtn);
    stopBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      void finishRecording({ autoSend: e.shiftKey });
    });

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'ptmod-voice-record-action ptmod-voice-record-send';
    sendBtn.setAttribute('title', t('停止并直接发送给 Gemini', 'Stop and send immediately to Gemini'));
    sendBtn.setAttribute('aria-label', t('停止并发送', 'Stop and send'));
    sendBtn.appendChild(makeSendIcon());
    isolatePointerEvents(sendBtn);
    sendBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      void finishRecording({ autoSend: true });
    });

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ptmod-voice-record-action ptmod-voice-record-cancel';
    cancelBtn.setAttribute('title', t('取消录音（不保存 · Esc）', 'Cancel recording (discard · Esc)'));
    cancelBtn.setAttribute('aria-label', t('取消录音', 'Cancel recording'));
    cancelBtn.appendChild(makeCloseIcon());
    isolatePointerEvents(cancelBtn);
    cancelBtn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      cancelRecording();
    });

    pill.append(stopBtn, sendBtn, cancelBtn);
    slot.appendChild(pill);
    session.levelEl = dot;
    session.timeEl = timeEl;
  }

  function teardownAudio(session) {
    if (!session) return;
    if (session.timerId) clearInterval(session.timerId);
    try { session.processor?.disconnect?.(); } catch {}
    try { session.source?.disconnect?.(); } catch {}
    try { session.gain?.disconnect?.(); } catch {}
    try { session.stream?.getTracks?.().forEach(tr => tr.stop()); } catch {}
    try { void session.audioCtx?.close?.(); } catch {}
  }

  function cancelRecording(silent = false) {
    const session = activeSession;
    if (!session) return;
    activeSession = null;
    teardownAudio(session);
    if (session.slot?.isConnected) {
      renderIdleSlot(session.slot, session.card);
      if (!silent) showToast(session.slot, t('已取消录音', 'Recording discarded'), 'info', 1600);
    }
  }

  async function finishRecording({ autoSend = false } = {}) {
    const session = activeSession;
    if (!session) return;
    activeSession = null;

    const elapsedMs = Date.now() - session.startedAt;
    const chunks = session.chunks;
    const sampleRate = session.sampleRate;
    teardownAudio(session);

    if (session.slot?.isConnected) renderIdleSlot(session.slot, session.card);

    if (!chunks.length || elapsedMs < 250) {
      showToast(session.slot, t('录音时间太短，已忽略', 'Recording too short'), 'info', 1800);
      return;
    }

    try {
      const pcm = downsampleFloat32(chunks, sampleRate, TARGET_SAMPLE_RATE);
      const wavBuffer = encodeWavWithMarker(pcm, TARGET_SAMPLE_RATE);
      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const file = new File([wavBuffer], `voice-${stamp}.wav`, { type: 'audio/wav', lastModified: Date.now() });

      const attached = await attachAudioToComposer(file, session.card);
      if (!attached) {
        showToast(session.slot, t('未能附加音频到当前输入框', 'Could not attach audio to composer'), 'error', 3200);
        return;
      }

      const secLabel = `${(elapsedMs / 1000).toFixed(1)}s`;
      if (autoSend) {
        const sent = await waitAndClickSend(session.card);
        showToast(
          session.slot,
          sent
            ? t(`已发送 ${secLabel} 原声录音（用完自动删除）`, `Sent ${secLabel} audio (auto-deletes after turn)`)
            : t(`已附加 ${secLabel} 录音，请按 Enter 发送`, `Attached ${secLabel} audio — press Enter to send`),
          'info',
          2600
        );
      } else {
        showToast(
          session.slot,
          t(`已附加 ${secLabel} 原声录音（发送后自动删除）`, `Attached ${secLabel} audio (auto-deletes after turn)`),
          'info',
          2600
        );
      }
    } catch (err) {
      showToast(session.slot, t(`音频编码失败：${err?.message || '未知错误'}`, `Audio encode failed: ${err?.message || 'unknown'}`), 'error', 3400);
    }
  }

  async function startRecording(card, slot) {
    if (disposed) return;
    if (activeSession) {
      await finishRecording({ autoSend: false });
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      showToast(slot, t('当前环境不支持麦克风录音', 'Microphone API unavailable'), 'error', 3000);
      return;
    }

    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
    } catch (err) {
      showToast(slot, t(`无法访问麦克风：${err?.message || '权限被拒绝'}`, `Mic error: ${err?.message || 'permission denied'}`), 'error', 3500);
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      stream.getTracks().forEach(tr => tr.stop());
      showToast(slot, t('浏览器不支持 AudioContext', 'AudioContext unavailable'), 'error', 3000);
      return;
    }

    try {
      const audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      const gain = audioCtx.createGain();
      gain.gain.value = 0;

      const session = {
        card,
        slot,
        stream,
        audioCtx,
        source,
        processor,
        gain,
        chunks: [],
        sampleRate: audioCtx.sampleRate || 48000,
        startedAt: Date.now(),
        timerId: 0,
        levelEl: null,
        timeEl: null
      };

      processor.onaudioprocess = ev => {
        if (activeSession !== session) return;
        const input = ev.inputBuffer.getChannelData(0);
        session.chunks.push(new Float32Array(input));

        // Live amplitude pulse on the red dot
        if (session.levelEl) {
          let sum = 0;
          for (let i = 0; i < input.length; i += 8) sum += input[i] * input[i];
          const rms = Math.sqrt(sum / Math.max(1, input.length / 8));
          const scale = 1 + Math.min(0.45, rms * 4.5);
          session.levelEl.style.transform = `scale(${scale.toFixed(2)})`;
        }
      };

      source.connect(processor);
      processor.connect(gain);
      gain.connect(audioCtx.destination);

      activeSession = session;
      renderRecordingSlot(slot, session);

      session.timerId = setInterval(() => {
        if (activeSession !== session) return;
        const elapsed = Date.now() - session.startedAt;
        if (session.timeEl) session.timeEl.textContent = formatDuration(elapsed);
        if (elapsed >= MAX_RECORD_SECONDS * 1000) {
          void finishRecording({ autoSend: false });
        }
      }, 200);
    } catch (err) {
      stream.getTracks().forEach(tr => tr.stop());
      showToast(slot, t(`启动录音失败：${err?.message || '未知错误'}`, `Failed to start recording: ${err?.message || 'unknown'}`), 'error', 3400);
    }
  }

  function isExcludedComposer(el) {
    return !el || Boolean(el.closest('[data-testid="agy-inline-edit-host"], [data-agy-editor-slot], [role="dialog"]'));
  }

  function findComposerCards() {
    const found = [];
    const seen = new Set();

    const addUnique = el => {
      if (!el || seen.has(el) || isExcludedComposer(el)) return;
      seen.add(el);
      found.push(el);
    };

    // Tier 1: Native composer card class
    for (const el of document.querySelectorAll('.surface-composer-card')) {
      addUnique(el);
    }

    // Tier 2: Stable agent-input-box testid (covers AGY updates that rename .surface-composer-card)
    for (const box of document.querySelectorAll('[data-testid="agent-input-box"]')) {
      if (isExcludedComposer(box)) continue;
      if (found.some(c => box.contains(c) || c.contains(box))) continue;
      addUnique(box);
    }

    // Tier 3: Structural fallback via Message input contenteditable
    if (found.length === 0) {
      const inputs = document.querySelectorAll('[contenteditable="true"][aria-label], [contenteditable="true"][role="textbox"]');
      for (const inp of inputs) {
        if (isExcludedComposer(inp)) continue;
        const aria = (inp.getAttribute('aria-label') || inp.getAttribute('data-agy-original-aria-label') || '').toLowerCase();
        if (aria && !/message|input|ask|chat|prompt|输入|消息/.test(aria)) continue;
        let cur = inp.parentElement;
        for (let depth = 0; depth < 7 && cur && cur !== document.body; depth++) {
          const btns = [...cur.querySelectorAll('button')].filter(b => !b.closest('[contenteditable="true"]'));
          if (btns.length >= 2) {
            if (!found.some(c => cur.contains(c) || c.contains(cur))) {
              addUnique(cur);
            }
            break;
          }
          cur = cur.parentElement;
        }
      }
    }

    return found;
  }

  function isPillWrapper(el) {
    if (!el) return false;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/\brounded-full\b/.test(cls) && /\bbg-/.test(cls)) return true;
    return false;
  }

  function resolveInsertionSlot(card) {
    const scope = findComposerFooterScope(card);
    const dictationBtn = findDictationButton(card);
    const buttons = getNativeFooterButtons(card);
    const voiceStartBtn = buttons.find(b => b.getAttribute('data-testid') === 'voice-start-button');
    const cancelBtn = buttons.find(b => b.getAttribute('data-testid') === 'input-cancel-button');
    const sendBtn = findSendButton(card);
    const anchorBtn = dictationBtn || voiceStartBtn || sendBtn || cancelBtn || (buttons.length ? buttons[buttons.length - 1] : null);
    if (!anchorBtn || !anchorBtn.parentElement) return null;

    // Walk up any single-child wrapper (such as Radix Tooltip's <span> or voice pill wrapper)
    // until we reach the horizontal flex row containing sibling composer buttons.
    let cur = anchorBtn;
    for (let depth = 0; depth < 6 && cur.parentElement && cur.parentElement !== card; depth++) {
      const parent = cur.parentElement;
      if (isPillWrapper(parent)) {
        cur = parent;
        continue;
      }
      const cs = getComputedStyle(parent);
      const isRowFlex = cs.display.includes('flex') && (!cs.flexDirection || cs.flexDirection === 'row');
      if (isRowFlex && parent.children.length >= 2) {
        return { parent, before: cur };
      }
      if (parent === scope) return { parent, before: cur };
      cur = parent;
    }
    return { parent: anchorBtn.parentElement, before: anchorBtn };
  }

  function syncComposers() {
    if (disposed) return;
    const cards = findComposerCards();
    const activeSlots = new Set();

    for (const card of cards) {
      const target = resolveInsertionSlot(card);
      if (!target || !target.parent) continue;

      let slot = card.querySelector(`[${ATTR_ROOT}="slot"]`);
      if (!slot) {
        slot = document.createElement('span');
        slot.className = 'ptmod-voice-record-slot';
        slot.setAttribute(ATTR_ROOT, 'slot');
        renderIdleSlot(slot, card);
      }

      if (slot.parentElement !== target.parent || slot.nextSibling !== target.before) {
        try {
          target.parent.insertBefore(slot, target.before);
        } catch {}
      }
      activeSlots.add(slot);
    }

    for (const orphan of document.querySelectorAll(`[${ATTR_ROOT}="slot"]`)) {
      if (!activeSlots.has(orphan)) {
        if (activeSession?.slot === orphan) cancelRecording(true);
        orphan.remove();
      }
    }
  }

  function scheduleSync() {
    if (disposed || rafSync) return;
    rafSync = requestAnimationFrame(() => {
      rafSync = 0;
      syncComposers();
    });
  }

  // Hotkey: Alt+Shift+R to toggle recording on active composer, Escape to cancel while recording
  document.addEventListener('keydown', e => {
    if (disposed) return;
    if (e.key === 'Escape' && activeSession) {
      e.preventDefault();
      e.stopPropagation();
      cancelRecording();
      return;
    }
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyR') {
      e.preventDefault();
      e.stopPropagation();
      if (activeSession) {
        void finishRecording({ autoSend: false });
        return;
      }
      const cards = findComposerCards();
      const focusedCard = cards.find(c => c.contains(document.activeElement))
        || cards.find(c => c.closest('[data-testid="conversation-view"]'))
        || cards[0];
      const slot = focusedCard?.querySelector?.(`[${ATTR_ROOT}="slot"]`);
      if (focusedCard && slot) void startRecording(focusedCard, slot);
    }
  }, { capture: true, signal: abortCtrl.signal });

  window.addEventListener('beforeunload', () => {
    cancelRecording(true);
  }, { signal: abortCtrl.signal });

  injectStyle();
  syncComposers();

  observer = new MutationObserver(records => {
    for (const rec of records) {
      const target = rec.target;
      if (target?.closest?.(`[${ATTR_ROOT}]`)) continue;
      if (rec.type === 'childList') {
        scheduleSync();
        return;
      }
    }
  });
  observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  pollTimer = setInterval(syncComposers, 1500);

  globalThis.__ptmodVoiceRecord = {
    hash: BUNDLE_HASH,
    get active() { return !disposed; },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelRecording(true);
      abortCtrl.abort();
      if (rafSync) cancelAnimationFrame(rafSync);
      if (pollTimer) clearInterval(pollTimer);
      try { observer?.disconnect?.(); } catch {}
      document.querySelectorAll(`[${ATTR_ROOT}="slot"]`).forEach(el => el.remove());
      document.querySelectorAll('style[data-ptmod-voice-record-style]').forEach(el => el.remove());
    }
  };
})();
