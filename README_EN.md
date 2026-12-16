# Voice Recorder for Gemini (`agy-powertools-mods-voice-record`)

[中文说明](./README.md) | [English README](#)

A lightweight companion plugin for **Antigravity 2.0** (works standalone or side-by-side with [`agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools)) that adds an inline raw WAV audio recorder button next to the built-in voice dictation button in the chat composer bar.

## Features

- **Inline composer button**: Mounts seamlessly in the composer footer bar and adapts automatically to Antigravity light/dark themes and custom CSS themes.
- **Direct raw audio & full-payload send**: Records 16 kHz mono 16-bit PCM WAV directly in memory (zero external dependencies) and attaches it to the composer. Clicking the blue `↑` button, Antigravity's native Send button, or pressing `Enter` while recording automatically bundles the recording together with all existing text, `@file` mentions, images, and file attachments into one single message (with zero-loss attachment preservation).
- **Shortcuts**:
  - `Alt + Shift + R`: Start / stop recording and attach to composer
  - `Esc`: Cancel and discard current recording
- **Local & SSH support**: Recording runs inside your local Electron renderer window, so your local microphone works even when connected to a remote SSH host.
- **Ephemeral audio + context-preserving transcript**:
  - 100% in-memory recording; no temporary files written by the plugin.
  - Embeds a standard RIFF `LIST/INFO/ICMT` marker (`AGY_VOICE_EPHEMERAL`) in the WAV tail.
  - A bundled rule (`rules/AGENTS.md`) instructs the model to open voice-only replies with a single concise, context-aware blockquote (`> 🎙️ Voice: ...`), preserving spoken intent (and material tone) across future turns and chat history.
  - A `Stop` lifecycle hook (`scripts/cleanup-audio-hook.mjs`) removes only `.user_uploaded/*.wav` files carrying that marker after each turn completes, saving disk space and audio tokens while leaving manually uploaded `.wav` files untouched.
- **Resilient across AGY updates**:
  - Multi-tier composer & button anchor discovery (`.surface-composer-card` → `[data-testid="agent-input-box"]` → structural fallback).
  - Multi-tier file attachment (Powertools native adapter → React Fiber → `<input type="file">` → synthetic `Drop/Paste`).
  - Concise state-transition diagnostics logged to `~/.gemini/antigravity/sidecar_data/agy-powertools-mods-voice-record/voice-record/logs/sidecar.log`.

## Installation

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/OnionLocker/agy-powertools-mods-voice-record/main/install.ps1 | iex
```

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/OnionLocker/agy-powertools-mods-voice-record/main/install.sh | bash
```

### Offline / ZIP Install

Download [`main.zip`](https://github.com/OnionLocker/agy-powertools-mods-voice-record/archive/refs/heads/main.zip), extract it, and run `install.ps1` (Windows) or `bash ./install.sh` (macOS/Linux), then restart Antigravity.

## Troubleshooting After Antigravity Updates

Antigravity auto-updates may relaunch the app without `--remote-debugging-port=0` (or reset desktop shortcuts). If the button does not appear immediately after an update:

1. Completely quit Antigravity and reopen it via the patched shortcut (or via `agy-powertools`).
2. On Windows, you can also re-run `install.ps1` to ensure `--remote-debugging-port=0` is present on your Antigravity shortcuts.
3. Check `~/.gemini/antigravity/sidecar_data/agy-powertools-mods-voice-record/voice-record/logs/sidecar.log` for status messages.

## Runtime Scope & Security

- Connects only to Antigravity's local loopback CDP port (`127.0.0.1`, read from `DevToolsActivePort`).
- Zero external network requests, never modifies `app.asar` or `agy-powertools/`, and reads/stores no credentials.
- Registers one local sidecar (`sidecars/voice-record`), one `Stop` cleanup hook (`scripts/cleanup-audio-hook.mjs`), and one context-preservation rule (`rules/AGENTS.md`).

## Uninstall

Run `uninstall.ps1` / `uninstall.sh`, disable it from Antigravity's Customizations page, or remove `~/.gemini/config/plugins/agy-powertools-mods-voice-record/`.

## License

[MIT](./LICENSE) © 2026 OnionLocker
