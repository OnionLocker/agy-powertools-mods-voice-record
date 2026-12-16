# Voice Recorder for Gemini (`agy-powertools-mods-voice-record`)

[中文说明](#) | [English README](./README_EN.md)

一款面向 **Antigravity 2.0** 的轻量级原声录音插件（可独立使用，也与 [`agy-powertools`](https://github.com/WhiteBr1ck/agy-powertools) 完美并排共存）。  
它在对话框底部工具栏（原生听写按钮左侧）增加一个**原声录音按钮**：直接录制 16 kHz PCM WAV 音频并附加发送给 Gemini，且在对话回合结束后**自动清理临时音频（用完即删）**。

---

## 核心特性

- **内联原生风格按钮**：自动挂载在对话框底部工具栏，跟随 Antigravity 浅色/深色主题与自定义 CSS 主题。
- **原声直传 Gemini**：浏览器内存中实时录制 16 kHz 单声道 16-bit PCM WAV，无需额外依赖（无需 ffmpeg），支持**录音后附加到输入框**或**一键合并发送**（点击蓝色 `↑`、原生发送按钮或按 `Enter` 时，自动将录音连同当前输入框内的文字、`@文件` 引用以及图片/文件附件全量打包成同一条消息发送，并保护已有附件不被覆盖）。
- **快捷键支持**：
  - `Alt + Shift + R`：开始 / 停止录音（停止后附加到当前输入框）
  - `Esc`：取消当前录音并丢弃
- **本地 & 远程 SSH 窗口通用**：录音在本地 Electron 渲染进程完成，即使连接远程 SSH 服务器也能直接调用本机麦克风录音发送。
- **删音频、留文字（零残留不失忆）**：
  - 录音过程 100% 在内存中完成，不在本地写入任何临时文件。
  - 生成的 WAV 尾部写入标准 RIFF `LIST/INFO/ICMT` 标记（`AGY_VOICE_EPHEMERAL`）。
  - 通过内置规则（`rules/AGENTS.md`），当用户发送纯语音消息时，模型在回复开头自动以一行简洁引用块（`> 🎙️ 语音内容：...`）保留结合上下文转写的文字与关键语气，让后续轮次和历史记录不丢失对话意图。
  - 通过 `Stop` 生命周期 Hook（`scripts/cleanup-audio-hook.mjs`），在每轮对话结束后精准删除 `.user_uploaded/*.wav` 中带该标记的录音文件，**不占磁盘和后续音频 Token，且不会误删用户手动上传的任何音频**。
- **面向 AGY 版本更新的多层兼容**：
  - 多级对话框与按钮锚点降级查找（`.surface-composer-card` → `[data-testid="agent-input-box"]` → 结构兜底），避免官方 UI 类名微调导致按钮消失。
  - 多级音频附件注入（Powertools 原生适配器 → React Fiber → `<input type="file">` → `Drop/Paste` 兜底）。
  - Sidecar 状态变更日志输出到 `~/.gemini/antigravity/sidecar_data/agy-powertools-mods-voice-record/voice-record/logs/sidecar.log`，便于快速排查。

---

## 快速安装

### 方式一：Windows 一键安装（推荐）

在 PowerShell 中运行：

```powershell
irm https://raw.githubusercontent.com/OnionLocker/agy-powertools-mods-voice-record/main/install.ps1 | iex
```

> 安装脚本会自动将插件复制到 `%USERPROFILE%\.gemini\config\plugins\agy-powertools-mods-voice-record`，并检查桌面 / 开始菜单的 Antigravity 快捷方式是否包含 `--remote-debugging-port=0`。安装完成后**重启 Antigravity** 即可生效。

### 方式二：macOS / Linux 一键安装

在终端中运行：

```bash
curl -fsSL https://raw.githubusercontent.com/OnionLocker/agy-powertools-mods-voice-record/main/install.sh | bash
```

### 方式三：下载源码包离线安装（适合公司内网 / 直接分享链接）

1. 在本仓库页面点击 **`Code` -> `Download ZIP`**（或直接下载：[`main.zip`](https://github.com/OnionLocker/agy-powertools-mods-voice-record/archive/refs/heads/main.zip)）。
2. 解压后：
   - **Windows**：右键运行 `install.ps1`（或在解压目录执行 `powershell -ExecutionPolicy Bypass -File .\install.ps1`）。
   - **macOS / Linux**：在解压目录执行 `bash ./install.sh`。
3. 重启 Antigravity 即可在对话框右下角看到带小红点的麦克风图标。

---

## 更新 Antigravity 后按钮不显示怎么办？

本插件通过 Antigravity 本地回环 CDP 接口（`127.0.0.1`）挂载按钮，依赖启动参数 `--remote-debugging-port=0`：

- **原因**：Antigravity 官方自动更新完成后，更新程序通常会直接重启客户端（不带 `--remote-debugging-port=0`），或重置桌面快捷方式参数。
- **解决方法**：
  1. 如果已安装 `agy-powertools`：通过 Powertools 提示一键重启，或彻底退出后从桌面快捷方式重新打开 Antigravity。
  2. 如果未安装 `agy-powertools`：重新运行一次 `install.ps1`（会自动为快捷方式补回 `--remote-debugging-port=0`），然后彻底退出并重新打开 Antigravity。
  3. 排查日志：查看 `~/.gemini/antigravity/sidecar_data/agy-powertools-mods-voice-record/voice-record/logs/sidecar.log`。

---

## 远程 SSH 自动清理（可选）

使用 SSH 窗口时，**仅本地安装即可直接录音发送**。如果你也希望远程 Linux 主机上 Antigravity 缓存的 `.user_uploaded/*.wav` 在回合结束后自动清理，只需在远程 Linux 主机上同样执行一次：

```bash
curl -fsSL https://raw.githubusercontent.com/OnionLocker/agy-powertools-mods-voice-record/main/install.sh | bash
```

在无图形界面的 SSH 服务器上，Sidecar 会自动进入静默待机，仅保留 `Stop` Hook 执行用完即删。

---

## 安全与运行时范围披露

- **零外部网络请求**：插件运行期不连接任何外部域名，仅连接本机回环地址 `127.0.0.1` 的 Antigravity `DevToolsActivePort`。
- **零侵入修改**：绝不修改 `app.asar`、Antigravity 安装目录或 `agy-powertools/` 目录内的任何文件。
- **零凭据读取**：不读取、不存储任何 OAuth Token、API Key 或系统钥匙串凭据。
- **注册组件**：
  - 1 个本地 Sidecar：`sidecars/voice-record`（仅负责向 Antigravity 窗口注入录音按钮脚本）
  - 1 个 `Stop` Hook：`scripts/cleanup-audio-hook.mjs`（仅删除带 `AGY_VOICE_EPHEMERAL` 标记的 `.wav` 文件）
  - 1 条上下文留档规则：`rules/AGENTS.md`（仅在纯语音消息回复开头保留一行精简转写，避免删音频后后续轮次失忆）

---

## 卸载

- **Windows**：运行 `.\uninstall.ps1`，或直接删除 `%USERPROFILE%\.gemini\config\plugins\agy-powertools-mods-voice-record\`。
- **macOS / Linux**：运行 `bash ./uninstall.sh`，或直接删除 `~/.gemini/config/plugins/agy-powertools-mods-voice-record/`。
- 也可以在 Antigravity 的 **Customizations / Plugins** 页面直接禁用或移除。

---

## License

[MIT](./LICENSE) © 2026 OnionLocker
