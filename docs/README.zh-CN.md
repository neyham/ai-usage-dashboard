# AI Usage Dashboard

[English](../README.md)

把 Claude Code、Codex、Grok Build、Cursor、Antigravity Gemini、OpenCode Go 的当前
额度窗口与重置时间，以及 DeepSeek API 余额，集中放在一个本地桌面看板里。

**Windows · macOS · Linux · 无看板账号 · 无 analytics 或 telemetry**

![默认 IP 色块皮肤下四面板 2×2 横向卡，角色从卡片下角探出，使用合成的 Codex、Claude、X Subscription 与 OpenCode Go 数据](assets/dashboard.png)

![六个面板都使用圆环的 IP 皮肤：Codex、Claude、Antigravity、X、OpenCode Go、DeepSeek](assets/dashboard-six-rings.png)

![经典 EVA 分段进度条皮肤，同样的六张卡](assets/dashboard-eva.png)

> 图片来自正式 UI 和内置合成数据，不包含真实账号信息或 provider credential。

它面向同时使用多个 AI coding 工具的个人开发者，用于查看当前状态；它不是历史
成本分析、团队账单或 FinOps 服务。

## 可以查看什么

| Provider | 显示内容 |
| --- | --- |
| Claude Code | 可用额度窗口、重置时间、extra usage、订阅档位、cooldown 和缓存状态 |
| Codex | 额度窗口、重置时间、套餐、banked resets 及最早到期时间 |
| Grok Build | 合并后的 credit 用量（响应里有该字段时）、重置时间、套餐、可选月度 allowance、预付余额（Prepaid Balance），以及可用的 banked usage-limit reset |
| Cursor（旧版兼容） | 未切换旧套餐的兜底：Included、Auto、named-model API 用量、Grok Bot 配额、套餐和账期重置时间。Bot 查不到时不影响 Included / Auto / API |
| Antigravity | Gemini（Gemini 4 Neon / Carbon / Hydrogen）、Claude/GPT 以及服务端返回的其余配额组（5 小时和 7 天窗口）、重置时间、Google AI 套餐 |
| X Subscription | Grok 与 Grok Build（原 Cursor）共用的每周额度池，按产品（Chat、Bot、Build、旧 Cursor）分段显示，附带预付余额（Prepaid）与重置时间。已切换的账号合并为一张 X 卡 |
| OpenCode Go | 5 小时、每周、每月三档订阅额度及重置时间（Go 与 Go Plus） |
| DeepSeek | API 余额和余额不足状态 |

- 各个 provider 独立刷新；其中一个失败不会清空其他面板。
- 显示设置里 Grok 和 Cursor 合并为一个 **X** 开关。已切换到 X Subscription 的
  账号显示一张 X 卡；未切换的账号仍分别显示 Grok 和 Cursor，本机没登录的那一边
  会自动隐藏。
- OpenCode Go 只读取 `opencode auth login` 保存的 API key（OpenCode 2.x 的
  `opencode.db`，或 1.x 的 `auth.json`，其次是 `OPENCODE_API_KEY`），只显示服务端
  返回的百分比。Go 与 Go Plus 按模型分别设限额，因此不会用本地花费去估算额度，
  也无法区分这两个套餐。和 Grok、Cursor、Antigravity 一样，OpenCode Go 默认关闭，
  需要在显示设置里手动开启。
- 可以自由选择 0–7 张卡。两个面板上下通栏叠放；三个面板是 T 字（上通栏 +
  下两张）；四个面板是 2×2 横向卡。五个面板会铺满；若只有一个顶级套餐
  （SuperGrok Heavy、Cursor Ultra/Enterprise 或 Google AI Ultra），它会占
  左半通高；两个顶级套餐则平分上排。六张卡是 3×2，七张卡是上四下三。
- 默认皮肤是 IP 色块。小卡用双环；宽卡用进度条，角色从卡片下角探出。可在显示设置中切到
  经典 EVA 分段进度条（无看板娘）；选择会写入 `config.json` 的 `artSkin`。
- 三个平台均支持普通窗口和无边框全屏。
- 可以在显示设置中开启低功耗模式：停止动画和高开销合成效果，将时钟更新
  降为每分钟一次，并把自动刷新间隔下限设为 15 分钟；手动刷新不受影响。
- Windows 另外支持闲置启动和屏保模式。

## 安装

也可以直接前往 [最新 Release](https://github.com/neyham/ai-usage-dashboard/releases/latest)
下载安装包和 SHA-256 校验文件。

### Windows

```powershell
winget install --id neyham.AIUsageDashboard --exact --source winget
```

### macOS

```sh
curl -fsSL https://github.com/neyham/ai-usage-dashboard/releases/latest/download/install-macos.sh | sh
```

### Linux

Debian/Ubuntu 安装 `.deb`，其他发行版使用 AppImage：

```sh
curl -fsSL https://github.com/neyham/ai-usage-dashboard/releases/latest/download/install-linux.sh | sh
```

**Omarchy / Hyprland：** 安装脚本会落到 AppImage。捆绑的 Ubuntu WebKit 在 Hyprland
上常因 EGL 崩掉（空白窗）；HiDPI 且 `xwayland:force_zero_scaling` 时若不设
`GDK_SCALE`，字会极小。解包后用系统 `webkit2gtk-4.1`、`GDK_BACKEND=x11` 和
`GDK_SCALE=2`（1× 屏不要设 SCALE）。完整命令见英文
[README · Omarchy / Hyprland](../README.md#omarchy--hyprland)。

macOS 和 Linux 安装脚本会根据 Release 中发布的 SHA-256 文件校验下载内容。
当前安装包尚未代码签名，因此 Windows SmartScreen 或 macOS Gatekeeper 可能要求
手工确认。

## 本地优先与安全边界

- credential 和 live provider 请求由 Rust 后端处理。
- React renderer 只接收脱敏后的比例、重置时间、套餐、余额、时间戳和状态文字。
- 项目不运行中转服务器，不要求注册账号，也没有 analytics 或 telemetry。
- “本地优先”不等于 live mode 完全离线：启用 provider 后，Rust 后端仍会直接请求
  provider endpoint。
- 在 Settings 中填写的 DeepSeek key 会保存到当前用户的 `config.json`，不会写入
  usage cache，也不会再次显示在 UI 中。macOS/Linux 配置文件使用 0600 权限。

- macOS 上 Claude Code 把默认 profile 的登录存在 Keychain（`Claude Code-credentials`），
  面板通过 `/usr/bin/security` 只读读取；其他平台读取 `~/.claude/.credentials.json`。
- Claude 用量请求使用 Claude Code 自己的 User-Agent（`claude-cli/<版本> (external, cli)`），
  因为接口只把可用的免费重置次数返回给较新的 Claude Code CLI。版本取 `claude --version`
  和 2.1.323 中较新的一个，最多每 6 小时读取一次。面板仍然不是官方客户端。
- 缓存里某个窗口的重置时间已过时，不再显示它的旧百分比，等下一次刷新成功后恢复。
- `state.json` 同目录下的 `diagnostics.log` 记录每个 provider 状态变化的原因（状态文字、
  HTTP 状态码、错误描述），不含 token、key 或响应内容，上限 256 KiB。

完整说明见 [SECURITY.md](../SECURITY.md)。

## 不读取 credential 的离线演示

使用 `--judge-demo` 可以启动隔离的合成数据演示。它不会读取正常配置、credential、
cache，也不会构造 provider 网络请求；设置中仍可体验 0–7 张卡的布局。

Windows 安装包目前会添加 **AI Usage Dashboard (Judge Demo)** 开始菜单快捷方式。

## 兼容性与限制

- 当前版本为 `v0.10.0`：Windows、Linux、macOS。WinGet 社区源在新 GitHub
  Release 之后可能短暂滞后。
- 屏保和闲置启动工具仅支持 Windows。
- 项目使用 provider CLI 的 credential 格式和用量 endpoint，其中一部分不是公开
  API，未来可能变化。
- DeepSeek 面板显示 API balance，不是聊天产品的 token usage。
- 本项目与 Anthropic、OpenAI、xAI、Cursor、Antigravity、OpenCode、DeepSeek 没有隶属、背书或官方合作关系。

- 自本次许可变更起，neyham 拥有权利的项目代码和文档采用 [MIT + NO CLAUDE (MITNC-1.0)](../LICENSE)。此前授予的 MIT 许可和第三方条款继续有效。可选 IP 皮肤中的二次元角色立绘为基于 **ZipZipPipe** 社区「AI 娘」及上游原作者（含 DeepSeek 鲸鱼娘初设「上善无形」）的非商用二创改编，衍生立绘文件本身亦遵循 **CC BY-NC-SA 4.0** 协议（详见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)）。如需纯 MIT 商用构建，请使用无立绘的经典 EVA 皮肤并在打包前替换或移除 `src/assets/mascots-ip*` 素材。

源代码构建、provider 配置、刷新与缓存行为等完整技术说明请继续阅读
[英文 README](../README.md)。
