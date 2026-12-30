# AI Usage Dashboard

[下载安装包](https://github.com/neyham/ai-usage-dashboard/releases/latest) · [v0.11.2 更新说明](releases/v0.11.2.md) · [配置指南](setup.md) · [English](../README.md)

下一个任务用哪个工具？打开桌面看板就能比较剩余额度、重置时间和 API 余额。支持 Windows、macOS 和 Linux，无需注册看板账号，无遥测。

![Encore 聚焦视图，展示 Codex 用量、重置预告与其余五项服务](assets/dashboard.png)

*所有截图均使用模拟数据。*

## 三步开始

1. 从[发布页](https://github.com/neyham/ai-usage-dashboard/releases/latest)下载安装包和 SHA-256 校验清单。支持 Windows x64（EXE 或 MSI）、苹果芯片 Mac（DMG）和 Linux x64（DEB 或 AppImage）。安装包尚未签名。Windows 也可以运行 `winget install --id neyham.AIUsageDashboard --exact`，社区源更新可能稍晚。
2. 在各工具的官方客户端登录。想先离线体验，可以加 `--judge-demo` 启动。
3. 点**右下角日期和时间 → 设置**，在第一行选择跟随系统、中文或 English，勾选工具后保存。手动刷新、全屏、动效和 DeepSeek 密钥也在这里。

## Encore 特写

**聚焦**时，点侧栏切换主角，点主海报查看全部额度池、重置时间和缓存状态，也可单独重试。切到**总览**，看板会按启用数量自动排版，最多同时显示七项服务。

| 工具 | 可以看到什么 |
| --- | --- |
| Codex · 樱花粉 | 周额度、五小时额度、可用重置券及到期时间 |
| DeepSeek · 海洋蓝 | API 余额、今日与近七日估算支出 |
| Grok / X · 琥珀黄 | Chat、Bot 和 Build 用量、共享额度与预付余额 |
| Antigravity · 星云紫 | Gemini、Claude/GPT 及服务返回的其他模型池 |
| Claude Code · 珊瑚橘 | 周额度、五小时额度、额外用量及套餐 |
| OpenCode Go · 薄荷绿 | 五小时、每周和每月用量 |
| Cursor | 兼容旧套餐的 Included、Auto 和 API 用量 |

![六项服务的总览视图](assets/dashboard-overview.png)

**怎么看用量条？** 色条表示已用额度，竖线表示当前周期已经过的时间比例。色条超过竖线说明用得偏快，没到竖线说明还有余量。周期和重置时间明确时，竖线每分钟更新一次。

**重置雷达**按设备时区显示公开的全员重置公告。点击黄色预告查看来源。预告时间可能变化，请以账户实际额度为准。

**AI 快讯**在底栏连续向左滚动多条标题，省电模式下也会滚动。鼠标悬停或点击暂停键可暂停。系统开启「减少动态」时，用下一条按钮浏览。点开后，随机一位 AI 娘用自己的主题色播报 RSS 摘要，避开当前主角。方向键翻篇，Esc 关闭。可在设置中停用快讯。

## 数据与隐私

Rust 后端直连启用的服务。重置雷达约每 20 分钟查询三个公开追踪站，快讯每 30 分钟按界面语言读取[中文](https://airebao.com/feed.xml)或[英文](https://aitop.news/feed.xml)订阅源。两者都不发送账号凭据或用量数据。

在设置中输入的 DeepSeek 密钥会以明文保存在本机配置文件中。可改用环境变量 `DEEPSEEK_API_KEY`。缓存摘要也应妥善保管。支出根据采样到的余额下降估算，充值、过期和离线都可能影响结果。本项目独立开发，各平台接口可能变化。

## 本地构建

准备 Node.js 22.12+、Rust 1.90 和[系统依赖](setup.md#source-build-requirements)。依次运行 `npm ci`、`npm run app:dev`。测试前运行 `npx playwright install chromium`，再运行 `npm test` 和 `npm run test:rust`。使用 `npm run app:build` 生成安装包。

v0.11.0 统一了渲染方式，前端和视口测试总行数减少约 54.4%。详见[更新日志](../CHANGELOG.md)和[安全说明](../SECURITY.md)。

作者拥有的代码和文档采用 [MIT + NO CLAUDE](../LICENSE)，此前授权继续有效。角色美术遵循 CC BY-NC-SA 4.0，详见[第三方声明](../THIRD_PARTY_NOTICES.md)。
