# AI Usage Dashboard

[Download](https://github.com/neyham/ai-usage-dashboard/releases/latest) · [v0.11.2 release notes](docs/releases/v0.11.2.md) · [Setup guide](docs/setup.md) · [简体中文](docs/README.zh-CN.md)

See which AI tool has room for your next task. Compare usage windows, resets and API balances on a single desktop display. Runs locally on Windows, macOS and Linux. No dashboard account or telemetry.

![Encore Focus with Codex usage, a scheduled reset and five other tools](docs/assets/dashboard-en.png)

*The screenshots use synthetic data.*

## Get started

1. Download an installer and the SHA-256 list from [Releases](https://github.com/neyham/ai-usage-dashboard/releases/latest). Choose Windows x64 (EXE or MSI), Apple silicon (DMG) or Linux x64 (DEB or AppImage). Packages are unsigned. Windows users can also run `winget install --id neyham.AIUsageDashboard --exact`. The community index may lag.
2. Sign in through each tool's own client. To explore offline, launch with `--judge-demo`.
3. Select the **date and time at the bottom right → Settings**. Choose System, 中文 or English, enable your tools and save. This is also where you can refresh, switch fullscreen or motion, and configure DeepSeek.

## Encore

**Focus** pairs a full-body portrait with your most important number. Pick another card to bring it forward. Select the main poster to see all usage windows, reset times, cache status and retry options. **Overview** fits one to seven tools on screen.

| Tool | What to look for |
| --- | --- |
| Codex · pink | Weekly and five-hour usage, banked resets and expiry |
| DeepSeek · blue | API balance and estimated spending today and over seven days |
| Grok / X · amber | Chat, Bot and Build usage, shared limits and prepaid balance |
| Antigravity · purple | Gemini, Claude/GPT and extra model pools reported by the service |
| Claude Code · orange | Weekly and five-hour windows, extra usage and plan |
| OpenCode Go · mint | Five-hour, weekly and monthly usage |
| Cursor | Included, Auto and API usage on supported legacy plans |

**Reading the bars.** The fill shows quota used. The vertical tick shows how much of the current window has elapsed. If the fill passes the tick, you are spending faster than an even pace. A shorter fill means you have room to spare. The mark updates every minute when a reset time and window duration are available.

**Reset Radar** shows public announcements in your time zone. Select a yellow notice for its source. Check your own quota before relying on a predicted reset.

**AI News** scrolls multiple headlines across the bottom, even in low-power mode. Hover to hold the strip or use the pause button. With system reduced motion enabled, use the next button to browse. Select a headline to read the RSS summary. A randomly chosen character hosts each story in her own colors. Use the arrow keys to browse and Esc to close. Turn news off in Settings.

## Data and privacy

The Rust backend contacts enabled providers directly. Radar checks three public trackers about every 20 minutes. News checks the [English](https://aitop.news/feed.xml) or [Chinese](https://airebao.com/feed.xml) feed every 30 minutes. Neither sends account credentials or usage figures.

A DeepSeek key entered in Settings is stored in plain text in your local configuration. Set `DEEPSEEK_API_KEY` instead to keep it out of that file. Treat cached summaries as private. Spending estimates count observed balance drops and can miss activity between samples. Provider interfaces can change. This is an independent project.

## Build and contribute

Use Node.js 22.12+, Rust 1.90 and the [platform prerequisites](docs/setup.md#source-build-requirements). Run `npm ci` and `npm run app:dev`. For checks, install Chromium with `npx playwright install chromium`, then run `npm test` and `npm run test:rust`. Build installers with `npm run app:build`.

The v0.11.0 redesign replaces separate themes with one renderer, cutting frontend and viewport test lines by about 54.4%. See the [changelog](CHANGELOG.md) and [security policy](SECURITY.md).

[MIT + NO CLAUDE](LICENSE) covers owner-controlled code and documentation. Prior grants remain in effect. Character artwork is licensed under CC BY-NC-SA 4.0. See [third-party notices](THIRD_PARTY_NOTICES.md).
