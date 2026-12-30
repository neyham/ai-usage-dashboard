# Changelog

All notable changes to this project are documented in this file.

## [0.11.2] - 2026-12-30

### Fixed

- Restored elapsed-time markers to quota bars in Focus, the side list and Overview. The details panel uses the same marker and calculation. Markers update each minute and are omitted when the quota period or reset time is unknown.

## [0.11.1] - 2026-12-30

### Fixed

- AI News now scrolls through multiple headlines in low-power mode, even with character motion turned off. System reduced motion keeps manual navigation.
- Select any visible headline to open its summary. The ticker pauses while you read, hover or use the pause button. The date, clock and AI News logo stay fixed.

## [0.11.0] - 2026-12-30

### Added

- Encore Focus and Overview for one to seven tools, with six character palettes, full-body posters and distress artwork.
- Reset Radar for public announcements in local time, plus optional bilingual AI News with rotating hosts and in-place RSS summaries.
- Estimated DeepSeek spending for today and the last seven days, based on sampled balance changes.

### Changed

- The date and time open the view, Radar and Settings menu. Settings now put language first.
- One renderer replaces the old themes. Frontend source and viewport tests together went from 9,303 to 4,239 lines (54.4% fewer) relative to the preceding main commit.
- Installer upgrade tests now start from 0.10.0. See [release notes](docs/releases/v0.11.0.md) for platform details.

### Fixed

- Failed provider cards retry independently. Antigravity credential changes can trigger recovery, and Linux file-backed logins are checked for account changes.

## [0.10.0] - 2026-12-11

### Security

- Updated `cookie` (`0.18.1` -> `0.18.3`, `RUSTSEC-2026-0594`), `serde_json`
  (`1.0.154` -> `1.0.157`, `RUSTSEC-2026-0649` / `0650` / `0659`), `url`
  (`2.5.8` -> `2.5.9`, `RUSTSEC-2026-0592`), and yanked `pin-project-lite`
  (`0.2.17` -> `0.2.19`) in `src-tauri/Cargo.lock`.

### Added

- **Live reset countdowns and pace ticks.** Usage bars now prepend live
  relative countdowns (`RESET IN 2D 8H · ...`) and draw linear expected-pace
  reference ticks across `5H`, `7D`, and calendar-month windows, ticking once
  per minute while the dashboard is visible.
- **X / Grok Build prepaid balance chip.** Positive prepaid credit balances
  reported by the Grok billing API now render alongside the unified X usage
  bar and ring legend (`PREPAID · $XX.XX`).
- **Dynamic Antigravity quota groups.** Server-reported model-specific groups
  beyond Gemini and Claude/GPT are preserved dynamically (up to two extra
  groups rendered) instead of hardcoding the retired Argon group.
- **Tier-aware 3-card hero layout.** Three-card dashboards now promote the
  highest subscription tier (`L > M > S`, with `Ultra`/`Heavy` preferred over
  `Super`) to the full-width top hero row, matching five-card layout rules.

### Changed

- **Antigravity artwork and WebP asset slimming.** Replaced the default
  Antigravity IP mascot with the cat-eared Gemini-chan set, removed 30 unused
  legacy PNGs, and converted all 60 bundled IP sprites to WebP (cutting the
  bundled native binary size by ~68%).
- **IP & Classic EVA visual polish.** Removed fuzzy black strokes on small IP
  metadata labels, improved light-card contrast (`DeepSeek`, `OpenCode Go`),
  replaced DeepSeek's empty black ring track with a gold decorative halo, and
  refined Classic EVA `CNY` balance typography.
- **Antigravity CLI version header.** Sends the newer of the local
  `agy --version` (cached 6 hours) and floor `1.5.28` instead of a static
  `1.3.6` header, and prunes expired entries from the in-memory refresh cache.
- **Release upgrade baseline & third-party notices.** Release upgrade checks
  now use `0.9.7` as the baseline, and `THIRD_PARTY_NOTICES.md` documents the
  CC BY-NC-SA 4.0 attribution and ShareAlike terms for the optional IP mascot
  artwork.

### Fixed

- **Grok CLI auto-renewal on system PATH installs.** Renewing an expired
  `~/.grok/auth.json` OIDC token now falls back to `grok` on `PATH` and common
  system install directories (`/opt/homebrew/bin`, `/usr/local/bin`,
  `/usr/bin`, `~/.local/bin`) with `GROK_HOME` pinned, instead of failing when
  `~/.grok/bin/grok` is absent.
- **Grok unified X billing detection.** Unified X billing accounts that have
  only used Grok Build in the current period (with unified billing markers) no
  longer fall back to legacy split mode.
- **Antigravity Gemini-first readout & mascot mood sync.** Multi-group
  Antigravity cards keep the headline readout, 6-card ring, and mascot mood
  aligned on the primary Gemini quota whenever Gemini windows are present,
  while still rendering Claude/GPT and extra groups below with their own bar
  tones.
- **README Keychain documentation.** Removed the outdated statement claiming
  macOS Keychain Claude logins were unsupported.

## [0.9.7] - 2026-11-20

### Security

- Updated `rusqlite` from 0.32.1 to 0.41.1 (bundling `libsqlite3-sys` 0.39.1)
  to address `RUSTSEC-2026-0459` / `CVE-2026-119375`.
- Updated `rustix` from 1.1.4 to 1.1.6 to address `RUSTSEC-2026-0486`.

### Changed

- Release upgrade checks use 0.9.6 as the baseline.

## [0.9.6] - 2026-11-20

### Fixed

- Claude on macOS: the login is read from the Keychain item
  `Claude Code-credentials`, where Claude Code stores the default profile,
  before the `~/.claude` files. The card previously showed `LOGIN REQUIRED`
  on a Mac with no credential file. Renewal through the `claude` command works
  for the Keychain login too.
- Claude: saved limit resets ("Reset for free") show again. The usage
  endpoint now returns them only to a request that identifies as a recent
  Claude Code CLI, so the usage request sends
  `claude-cli/<version> (external, cli)` as its user agent instead of the
  browser one. The version is the newer of `claude --version` (read through
  `claudeCodeCommand`, at most every six hours) and 2.1.323.
- A cached window whose reset time has passed no longer shows its old
  percentage and reset label. The same applies to a saved-reset count past
  its earliest expiry.
- Antigravity: an access token refreshed in memory, and the OAuth client that
  worked, are reused until the token expires instead of scanning the `agy`
  binary and asking Google again on every refresh.

### Added

- `diagnostics.log` beside `state.json`: one line each time a provider's
  outcome changes, plus the reason a Claude or Antigravity login renewal
  failed. No tokens, keys, or response bodies; 256 KiB with one older copy.

### Changed

- Release upgrade checks use 0.9.5 as the baseline.

## [0.9.5] - 2026-11-08

### Fixed

- Antigravity: refreshing an expired access token works again with `agy` 1.4
  and later. Those binaries place the OAuth client secret beside a few
  identifier bytes, so the scanned run was 33 or 36 characters instead of 28
  and Google returned `invalid_client`. Secret candidates now try the
  standard lengths (28, 24, 32, 36) before the raw run.
- Grok: right after a weekly reset, a unified X pool response with no usage
  figures stays one X pool card at 0% inside its current period instead of
  splitting into Grok and Cursor at `--%`.
- With only Cursor enabled, a cached X pool card counts as cached data, so the
  summary is partial rather than empty.

### Changed

- Dependencies: reqwest 0.13.4 (form encoding opt-in), dirs 7.0.0, tokio
  1.54.1 (1.54.0 was yanked for RUSTSEC-2026-0384), serde_json 1.0.154, tauri-build 2.7.2, lucide-react 1.57.0,
  @fontsource/jetbrains-mono 5.3.0, postcss 8.5.31, playwright 1.64.1.
- Release upgrade checks use 0.9.4 as the baseline.

## [0.9.4] - 2026-10-19

### Added

- Claude: saved limit resets ("Reset for free") usable now, with the earliest
  expiry, on the BANKED RESETS line (`resetCreditsAvailable`,
  `resetCreditsExpireLocal`). The usage request asks for `cedar_ember=1` and
  retries once without it on 400/403.
- Codex: a top-level `chatgpt_base_url` in the `config.toml` beside
  `auth.json` moves the usage and reset-credit endpoints. Only https bases are
  used.
- Display Settings can clear a saved DeepSeek key (CLEAR, then SAVE). A key
  from `DEEPSEEK_API_KEY` is not affected.

### Fixed

- Windows: renewing an expired Claude login now starts Claude Code through its
  npm `.cmd` shim, answers the console's cursor-position query so it does not
  stall, and ends the whole process tree afterwards.
- Claude: when the all-models week is missing, the 7D figure is the most
  constrained scoped weekly window rather than the first one listed.

### Changed

- Antigravity's grouped ring chips show a short reset inline (the date for 7D,
  the time for 5H). The narrowest six-card layout still hides them.
- Release upgrade checks use 0.9.3 as the baseline.

## [0.9.3] - 2026-10-16

### Added

- Antigravity: the separate Gemini 4 Argon weekly quota on paid Pro plans
  (`argonSevenDayPercent`, `argonSevenDayResetLocal`), shown as an ARGON lane.

### Fixed

- The Antigravity card failed when the quota summary returned only the
  "Claude and GPT models" group. Only a summary with no usable window is an
  error now.
- The quota summary returns only the groups the calling client version knows;
  the request now names the Antigravity CLI version, restoring Gemini.
- Usage bars carry their own warning tone again (amber past 70%, red past 88%).
- Cached summaries show RATE LIMITED for any provider in its 429 cooldown.
- OpenCode Go: an unreadable configured credentials file reports CREDENTIAL
  ERROR; an oversized `auth.json` is rejected instead of truncated.
- The Antigravity CLI's `go-keyring-base64:` keychain entry is decoded.

### Changed

- Each card's headline is its first 7D window (Gemini 7D on Antigravity, the
  weekly pool on X); cards with no 7D window keep the busiest figure. The
  readout colour and pulse follow the figure shown; card tone and mood still
  follow the busiest window.
- Antigravity's ring draws Gemini first.
- Grouped quota windows put the group name in a leading column in IP cards
  and the EVA skin.
- Ring cards in a row share one ring size; ring characters share one scale.
- Release upgrade checks use 0.9.2 as the baseline.

## [0.9.2] - 2026-10-15

### Fixed

- OpenCode Go ring art was an enlarged crop of the corner art and looked
  larger than the other characters. It is redrawn as a centred, waist-up
  pose at the shared ring scale, in all five moods.
- An OpenCode Go window at 100% showed NOMINAL while the server reported
  `ok`. A full window is now QUOTA EXHAUSTED whatever the status; another
  status counts only when it names a limit.

### Changed

- The npm and bundle descriptions list OpenCode Go.
- Release upgrade checks use 0.9.1 as the baseline.

## [0.9.1] - 2026-10-15

### Added

- OpenCode Go: 5-hour, weekly, and monthly subscription windows with reset
  times (Go and Go Plus). The API key is read, read-only, from OpenCode's own
  login (`opencode.db` for OpenCode 2.x, `auth.json` for 1.x, then
  `OPENCODE_API_KEY`); `openCodeGoCredentialsPath` overrides it. Only
  server-reported percentages are shown. Disabled by default.
- Seven-card layout (four over three) for an unswitched X seat with every
  provider enabled.
- Corner-emerging character poses for wide IP cards, in all five moods, and an
  OpenCode Go character.

### Changed

- Display Settings has one "X · Grok + Cursor" toggle instead of separate Grok
  and Cursor toggles; `enabledProviders` keeps both keys. A seat already on the
  unified X pool no longer reads Cursor's own feed. An unswitched seat hides
  the side with no local login while the other side works.
- The X ring is one ring split by product instead of an inner ring for the
  busiest product.
- Unswitched Cursor cards use the X (Grok) character; the Cursor character was
  remade as OpenCode Go.
- A spent quota (`QUOTA EXHAUSTED`) shows a LIMIT chip instead of ERROR.
- Release upgrade checks use 0.9.0 as the baseline.

### Fixed

- EVA skin: four-row cards (Antigravity groups, Cursor breakdown) overlapped
  the panel header and footer.
- IP skin: the floating clock and buttons covered card titles, notably the
  middle card in the five-card layout with three cards on top.

## [0.9.0] - 2026-10-13

### Added

- The X Subscription: when a switched seat's Grok billing reports one shared
  weekly pool, Grok and Cursor fold into a single X card. Either toggle is
  enough to read the pool. The card shows the weekly total as one bar split by
  product (Chat, Bot, Build, Cursor), with its reset time. Unswitched accounts
  keep separate Grok and Cursor cards.
- Antigravity reads the "Claude and GPT models" quota group next to Gemini and
  shows both under GEMINI and CLAUDE · GPT headings.
- Recognize X Subscription tier names (Plus, Premium, Super, Ultra); Super and
  Ultra get the large card.

### Changed

- Antigravity's headline percentage is its tightest window, like other cards,
  instead of always the 7-day window.
- Usage bars support grouped headings and segmented fills. DeepSeek's balance
  is labelled.
- The X card hides legacy tier names (such as SuperGrok) that xAI still reports
  for some switched seats.
- Release upgrade checks use 0.8.9 as the baseline.

## [0.8.9] - 2026-10-11

### Fixed

- Codex usage requests send `Accept: application/json`.
- Stopping a Claude Code login probe on Linux no longer kills unrelated
  processes. procps 4.0.4 `kill` read `-KILL -19` as `kill(-1)`; the
  process-group ID is now passed after `--`. This also hung Linux CI.
- The usage cache (`state.json`) is written owner-only (`0600`) on Unix, and
  files from older versions are tightened on load.

### Changed

- Require Rust 1.90 and update Tauri to 2.12, Vite to 8, and
  `@vitejs/plugin-react` to 6, plus Playwright, PostCSS, and tokio.
- Source builds require Node.js 20.19+ or 22.12+ (needed by Vite 8).
- Release upgrade checks use 0.8.8 as the baseline.
- Drop the unused rustls TLS backend. All providers already used the OS TLS
  stack, which became reqwest's default once `native-tls` was enabled in 0.8.4.

## [0.8.8] - 2026-10-03

### Fixed

- Improve Grok, Cursor, and Antigravity mascot positioning inside the IP skin's
  circular gauges. Enlarge and lower Grok to hide its straight waist edge.
- Release installer checks use the candidate version from package metadata and
  test upgrades from 0.8.7 on Windows, Linux, and macOS.
- Reject release tags that disagree with application or lockfile versions.

### Changed

- Refresh the default four-card and six-ring README screenshots with synthetic data.

## [0.8.7] - 2026-10-01

### Changed

- Complete Grok's cropped twin-tail silhouette across all five expressions.
  Soften Cursor's pink field and shift Antigravity to a blue-leaning emerald.
- Redesign Cursor and Antigravity mascots with consistent five-state expressions.
  Six-card layouts now place Antigravity third and DeepSeek sixth.
- Release builds remap local source and toolchain paths to neutral build paths.
- Update rustls and affected npm build dependencies to patched versions.
- Grok: the usage meter uses the combined `creditUsagePercent` when the
  credits response includes it. That figure is the account cap. A Grok Build
  product slice is used only when the combined figure is absent.
- Claude: the card shows an allowlisted subscription tier from the local
  Claude Code credential file (`Pro`, `Max`, `Max 5x`, `Max 20x`, `Team`,
  `Enterprise`). The usage endpoint does not return a plan. Unknown values
  stay hidden, and the credential file stays read-only.
- Claude: expired file credentials trigger a best-effort recovery probe using Claude Code in a
  private terminal, allowing it to renew its own credential file. The
  dashboard does not call Anthropic's token endpoint and does not send a billed
  prompt. Attempts are serialized and limited to one every 30 minutes.
  `claudeCodeRefreshEnabled` no longer gates this.
  Renewal disables built-in tools and user hooks only for the probe, preserves
  user connection settings, and lets Claude Code allocate a fresh session ID.
- Claude: use still-valid access tokens, reread credentials before renewal and
  cooldown rejection, and bind CLI renewal to the selected native profile.
  `CLAUDE_CONFIG_DIR` is respected; imported filenames remain read-only.
- Compact EVA settings controls keep a 44×44 touch target.

## [0.8.6] - 2026-09-25

### Fixed

- Grok: a unified-billing credits response that includes the weekly window but
  omits `creditUsagePercent` stays nominal. The reset time is kept and the
  percentage stays unknown. A monthly `0/0` allowance is not treated as zero
  usage, and the card is no longer marked API ERROR.

### Changed

- Cursor lanes use the same names as CodexBar: Total, Cursor, and Third Party.
  The underlying fields are unchanged (`totalPercentUsed`, `autoPercentUsed`,
  `apiPercentUsed`).

## [0.8.5] - 2026-09-06

### Fixed

- Antigravity: read Gemini quota from `daily-cloudcode-pa.googleapis.com`. The
  unprefixed `cloudcode-pa` host returns dummy `remainingFraction` values (often
  ~2% weekly / 0% 5-hour used) while CodexBar and `agy` show the real limits.

## [0.8.4] - 2026-08-31

### Fixed

- Cursor: call `usage-summary` with the OS TLS stack and HTTP/1.1, send
  `Origin` on the GET (same request that worked in 0.8.2), and try decoded
  `::` before `%3A%3A`. The 0.8.3 rustls GET without `Origin` still came back
  `AUTH FORBIDDEN` for a session cookie that OpenSSL accepted.

## [0.8.3] - 2026-08-31

### Fixed

- Cursor: if `usage-summary` rejects an unexpired CLI session (`401`/`403`),
  try the next login source instead of sticking on `AUTH FORBIDDEN`. Linux also
  reads `~/.cursor/auth.json` and the `cursor-access-token` secret-tool item.
  Session cookies now use the cursor.com / CodexBar form
  `WorkosCursorSessionToken={userId}%3A%3A{token}` (retrying decoded `::` if
  that encoding is rejected) and no longer send `Origin` on the GET.

## [0.8.2] - 2026-08-28

### Changed

- Two enabled panels sit side by side as near-square ring cards instead of
  stacking as landscape bars.
- Three enabled panels use a T: the first provider spans the top row; the
  other two sit side by side below.
- Four enabled panels use a 2×2 grid of landscape cards instead of four
  portrait columns.

## [0.8.1] - 2026-08-26

### Added

- Show **Grok Bot** quota on the Cursor card (same `GetSandUsageStatus` feed
  the Telegram daily-monitor uses). Cursor Included/Auto/API stay as they are;
  a missing Bot response does not fail the Cursor panel.

### Changed

- Cursor Included and Auto share one billing-cycle reset label instead of
  printing the same time twice. Usage bars keep even row height.

## [0.8.0] - 2026-08-22

### Changed

- Restyle Grok, Cursor, and Codex IP mascots to the same dumpling clay-chibi
  娘 look as DeepSeek: simple oval eyes, round bodies, matte toy shading.
  Grok is a close-up dumpling Mars girl with a rocket hair clip; Cursor is a
  long-haired mouse girl without a tail; Codex is a mint headset operator in
  a listening pose.
- Show Antigravity's real Google AI plan instead of the product name. The
  product name `Antigravity` is not a plan and is no longer labeled Free;
  Google AI Pro/Ultra come from `paidTier` or a real tier id. The featured
  quota number is the 7-day window. Compact Antigravity cards keep the ring
  gauge. Token refresh scans a large installed `agy` binary and strips
  neighboring bytes that would otherwise corrupt the OAuth client.
- Show Cursor Included, Auto, and API usage as three labeled percentages
  instead of a blended monthly figure. Compact Cursor cards use the ring
  gauge; wide cards keep the three bars in the panel accent.
- Show Grok banked usage-limit resets when the account has any remaining.
- Classic EVA skin no longer draws mascots. It uses segmented NERV-style
  progress bars.
- Compact IP rings draw the hotter of the outer/inner windows so a spent 5H
  quota is not hidden behind a calm 7D arc.
- Refresh README screenshots: five-panel IP, six compact IP rings, and the
  classic EVA skin.

## [0.7.0] - 2026-08-21

### Added

- Add opt-in **Cursor** usage tracking on Windows, macOS, and Linux. The
  dashboard reads the official CLI login or the Cursor desktop session, then
  shows included monthly usage, named-model API usage, plan, and billing-cycle
  reset. Cursor stays off by default so an upgrade never starts reading a new
  credential source without an explicit selection.
- Add opt-in **Antigravity** Gemini quota tracking on Windows, macOS, and
  Linux. The dashboard reads the official `agy` OAuth file or the OS keyring
  item current `agy` builds write, may refresh an expired access token in
  memory without embedding Google OAuth client secrets, and shows the Gemini
  5-hour and weekly windows. Antigravity stays off
  by default.
- Add an **IP color-slab** art pack with original mascot restyles. Wide
  top-tier cards use labeled usage bars; compact cards keep the dual ring.

### Fixed

- Continue Cursor credential discovery after an expired CLI or Keychain token
  so a still-valid desktop `state.vscdb` session can be used.
- Report a missing macOS Cursor Keychain login as `LOGIN REQUIRED` instead of
  `CREDENTIAL ERROR`.
- Remove the dead Antigravity expired-session branch that always returned
  `SESSION EXPIRED`.
- Fetch enabled providers in parallel so six live panels no longer stack
  network timeouts into the frontend refresh limit.
- Read current `agy` logins from the OS keyring when
  `antigravity-oauth-token` is absent, so Linux GNOME Keyring sessions are not
  reported as `LOGIN REQUIRED`.

### Changed

- Make the IP color-slab skin the default. Display Settings can switch back to
  the circular ring-gauge HUD. Existing configs that already saved `artSkin`
  keep that choice.
- Stop embedding Google installed-app OAuth client secrets. Antigravity
  in-memory refresh now uses `ANTIGRAVITY_OAUTH_CLIENT_ID` /
  `ANTIGRAVITY_OAUTH_CLIENT_SECRET`, `client_id`/`client_secret` on the local
  login JSON, or a scan of an installed `agy` / Antigravity.app (same approach
  as CodexBar). If none are found, an expired session reports
  `SESSION EXPIRED` until `agy` refreshes the login.
- Windows now reads only native Windows credential files. Automatic Ubuntu WSL
  fallback and explicit `wsl:<distro>:<path>` credential paths are removed.
- Five enabled panels now fill the grid. Exactly one top-tier plan
  (SuperGrok Heavy, Cursor Ultra/Enterprise, or Google AI Ultra) gets the
  left half; two top-tier plans split the top row. One to four panels stay
  equal columns, and six stay a 3×2 wrap.
- Display Settings now shows the six provider toggles in two columns so Cursor
  and Antigravity stay on-screen on short displays.
- Soften the six-panel palette: chrome stays ink-colored, each provider keeps
  one muted accent, and the ring gauge no longer adds extra neon glows.
- Add a Q-version mascot to each panel. The face follows usage: idle under
  35%, focused to 70%, tense to 88%, collapsed above that, and a confused
  shrug on login or credential failures. The figure is the panel body
  protagonist, with a mood halo and peak-usage numeral; decorative radar and
  DeepSeek histogram are gone.
- Unify provider accents to one lightness/chroma and drop leftover cyan
  decoration so each panel is only ink + its own accent + ok/warn/danger.
- Replace segmented usage bars with a square ring gauge. The mascot stands
  in the ring, the arc is usage, and the peak numeral sits in the opening.
- Scale the ring numeral with the gauge, enlarge the mascot so it fills the
  dial, clear a faint box from the Cursor art, and tint DeepSeek's empty
  track with the panel accent.

## [0.6.0] - 2026-08-05

### Added

- Add a persisted **Low Power Mode** in Display Settings. It stops decorative
  animation, removes the most expensive full-screen WebView compositing layers
  and glows, updates the clock once per minute, pauses renderer work while the
  window is hidden, and raises automatic provider refreshes to a 15-minute
  minimum without affecting manual refresh.

## [0.5.0] - 2026-08-02

### Added

- Settings toggle for **windowed vs fullscreen** on Windows, macOS, and Linux.
  Choice is persisted as `windowMode` in `config.json`, applied at launch when
  no CLI override is present, and switchable at runtime from Display Settings
  (screensaver launches remain fixed at start).
- Write-only DeepSeek API key input in Display Settings on all three desktop
  platforms. Blank input preserves the current key, successful saves refresh
  immediately, and the backend never returns the stored value to the UI.

### Fixed

- Distinguish provider setup and auth failures from generic transport errors:
  DeepSeek reports `KEY MISSING` / `AUTH EXPIRED` / `AUTH FORBIDDEN` instead of
  a blanket `API ERROR` when the key is absent or rejected; Codex reports
  `LOGIN REQUIRED` / `AUTH EXPIRED` / `AUTH FORBIDDEN` / `RATE LIMITED` on the
  corresponding credential and HTTP paths, while malformed/unreadable Codex
  credential files report `CREDENTIAL ERROR`. Claude and Grok already used
  dedicated auth statuses; the UI chip treats credential/setup states as auth.
- Harden UTF-8 BOM handling for `config.json` parsing with an explicit regression
  test, and tolerate a BOM when loading `state.json` cache files with its own
  regression test.
- Save provider and window changes through one transactional command, submit only
  changed fields, include an optional DeepSeek key in the same config transaction,
  preserve process-only CLI overrides, and roll the native window
  back if persistence fails. If the rollback itself fails, synchronize the backend
  and renderer to the actual OS window state instead of reporting the old mode.
  Fullscreen remains interactive with a visible cursor; only screensaver mode hides
  it, and a screensaver that cannot enter its required window state exits fail-closed.
- Create Mac/Linux `config.json` replacement inodes with mode 0600 and tighten
  existing upgrade configs at load because the direct DeepSeek settings path
  stores its key in that per-user file.
- Release the shared cache lock during network refreshes and persist bounded
  provider `Retry-After` cooldowns for Codex, DeepSeek, and Grok.
- Keep rate-limit and Grok authentication tags visible even when cached data is
  stale, and make the default Windows Ubuntu WSL Codex fallback read
  `auth.json` reliably through `wsl.exe`; a missing file reports `LOGIN REQUIRED`
  without misclassifying other WSL failures as missing credentials.
- Prevent the Linux installer from falling back to an amd64 AppImage on arm64,
  and stage release bundles by the requested version instead of the first stale
  artifact found in a reused target directory.

## [0.4.1] - 2026-07-31

### Added

- Multi-platform packaging for Linux and macOS: CI jobs on Ubuntu and macOS,
  Release builds for `.deb` / AppImage / `.dmg`, and one-line install scripts
  (`scripts/install-linux.sh`, `scripts/install-macos.sh`) that download assets
  from GitHub Releases and verify SHA-256 checksums.
- Linux package metadata (`deb` runtime depends) and macOS minimum system
  version in `tauri.conf.json`.

### Fixed

- Gate Windows-only Codex WSL helper imports so Linux/macOS builds compile
  without unused-import warnings.
- Fix rustfmt import order in the Codex fetcher so multi-platform CI
  `cargo fmt --check` passes.

## [0.4.0] - 2026-07-31

### Added

- Align Codex credential discovery with Claude and Grok on Windows: try the
  native `%USERPROFILE%\.codex\auth.json` first, then fall back to the default
  Ubuntu WSL home, and accept a bounded `wsl:<distro>:<absolute-path>` override.
- Show the available Codex banked-reset count and the earliest known expiry.
- Add opt-in Grok Build tracking for the server-reported usage period, reset
  time, and optional monthly billing allowance. The integration reuses the
  official CLI login, never sends or persists refresh-token values separately,
  and supports bounded `wsl:` credential reads or explicit Windows UNC paths
  into WSL.
- Restore dual-window Codex fixtures in Judge Demo / mock mode (5H + 7D) while
  keeping weekly-only as an independent UI regression scenario.

### Changed

- Render only rate-limit windows returned by a provider, so accounts without a
  Codex five-hour window no longer show an empty legacy row.
- Expand provider selection and responsive validation from zero-to-three to
  zero-to-four panels.

### Fixed

- Accept Claude responses with only one standard usage window or only the
  enterprise extra-usage budget instead of degrading the entire provider, and
  fall back to legacy or `limits[]` scoped weekly windows when necessary.
- Show the allowlisted Grok subscription tier reported by the official service
  (with the official CLI token claim as a fallback) instead of mislabeling the
  metered `GrokBuild` product as a `Build` plan.
- Renew an expired Grok access token through the official CLI before reporting
  `GROK SESSION EXPIRED`, retry one billing `401`, distinguish forbidden
  access, and serialize bounded renewal with a per-source 15-minute backoff.

### Security

- Bump PostCSS to 8.5.25 to address GHSA-r28c-9q8g-f849 (build-time path
  traversal advisory).

## [0.3.0] - 2026-07-17

### Added

- Added persistent home-screen provider selection. Disabled providers are
  removed from the dashboard and skipped by credential and network refresh
  paths.
- Added an isolated `--judge-demo` launch mode backed by bundled synthetic
  fixtures. It does not read normal configuration, credentials, or cache data,
  and never enters a live provider request path.
- Added an NSIS Start menu shortcut for the one-click Judge Demo experience.

### Changed

- Made the dashboard adapt cleanly to zero, one, two, or three selected provider
  panels across the existing Surface, compact, portrait, and Snap layouts.
- Preserved disabled-provider cache entries so a later re-enable can show the
  last known value before the next live refresh.
- Expanded Playwright coverage for provider selection, offline demo disclosure,
  and dynamic panel counts.

### Fixed

- Accept Codex usage responses that expose only one duration-labelled rate-limit
  window instead of failing the entire provider card when the legacy secondary
  window is null.

## [0.2.0] - 2026-07-12

### Changed

- Rebuilt the dashboard UI for Surface scaling, portrait, Snap, touch, and
  compact desktop layouts.
- Changed the normal refresh default and minimum to five minutes, with a
  15-minute floor in screensaver mode.
- Tightened the existing Rust-to-renderer boundary with sanitized status and
  error handling.
- Hardened the existing per-provider last-known-good cache and aggregate
  degraded-state calculation.
- Hardened Claude renewal with WSL-compatible locks, atomic writes, 429
  cooldowns, bounded CLI recovery, and a cross-process recovery throttle.
- Made malformed configuration, invalid mock modes, and malformed mock fixtures
  fail closed.
- Made the existing idle-task and screensaver installation scripts reversible
  and safer to upgrade or remove.
- Added Windows CI, Rust checks, and a Playwright viewport regression matrix.
- Added the MIT project license and bundled third-party font notices.

### Security

- Native Claude credential files are no longer directly modified during OAuth
  renewal.
- Provider credentials and raw API errors remain outside the renderer process.
- Updated `quick-xml`, `quinn-proto`, and `anyhow` to versions patched for the
  RustSec advisories current on 2026-07-11.

## [0.1.0] - 2026-06-09

- Initial public Tauri dashboard for Claude, Codex, and DeepSeek usage.
