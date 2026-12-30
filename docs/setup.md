# Setup and troubleshooting

[Back to the dashboard](../README.md)

## Install and try it

Download an installer and checksum file from [GitHub Releases](https://github.com/neyham/ai-usage-dashboard/releases/latest). Linux and macOS also have install scripts attached to each release. Inspect the script before running it. Use `VERSION=0.11.0 sh install-linux.sh` or `VERSION=0.11.0 sh install-macos.sh` to pin a published version.

Start with `--judge-demo` to use bundled test data. It keeps its service selection separate from your live configuration. Launch normally to use your existing logins.

## Runtime requirements

| Platform | Requirements |
| --- | --- |
| Windows 10/11 | WebView2 Runtime (usually present on Windows 11) |
| Linux | WebKitGTK 4.1, GTK 3 (see [packaging/linux](../packaging/linux/README.md)) |
| macOS | macOS 11+ |

## Source build requirements

- Node.js 20.19+ or 22.12+.
- Rust 1.90 or later.

**Windows:** `x86_64-pc-windows-msvc` toolchain and Visual Studio Build Tools with
**Desktop development with C++**. Build from PowerShell for Windows integration
(Task Scheduler and screensaver integration). A WSL build produces a Linux
binary instead.

**Linux (Ubuntu 24.04 example):**

```sh
sudo apt-get install -y build-essential curl wget file libssl-dev libgtk-3-dev \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf pkg-config
```

**macOS:** Xcode Command Line Tools (`xcode-select --install`).

## Account selection

Open Settings from the bottom-right date and time. Under Accounts & keys, open the local configuration file, or run the executable with `--config`. Restart after manual edits. Use native paths on Windows. Explicit credential paths take priority and a missing file will cause an error.

| Provider | Default credential source | Override |
| --- | --- | --- |
| Claude | `$CLAUDE_CONFIG_DIR` when set; otherwise the macOS Keychain item `Claude Code-credentials` (macOS only), then `~/.claude`: `.credentials.json`, then `credentials.json` | `claudeCredentialsPath` (native file path) |
| Codex | `~/.codex/auth.json` | `codexAuthPath` (native file path) |
| DeepSeek | `deepSeekApiKey` saved from Settings, then `DEEPSEEK_API_KEY` | Enter or replace it in Settings |
| Grok Build | `~/.grok/auth.json` | `grokCredentialsPath` (native file path) |
| Cursor | Official CLI login (`~/.cursor/auth.json` on macOS, `%APPDATA%\Cursor\auth.json` on Windows, `~/.config/cursor/auth.json` then `~/.cursor/auth.json` on Linux; macOS Keychain / Linux `secret-tool` `cursor-access-token`) or Cursor desktop `state.vscdb` | `cursorCredentialsPath` (`auth.json` or `state.vscdb`) |
| Antigravity | Official `agy` OAuth file `~/.gemini/antigravity-cli/antigravity-oauth-token`, then the OS keyring item `agy` writes (`service=gemini`, `account=antigravity`) | `antigravityCredentialsPath` (native file path; skips the keyring) |
| OpenCode Go | OpenCode's own API-key login: `opencode.db` (OpenCode 2.x, `credential` row `opencode-go`), then `auth.json` (1.x), under `$XDG_DATA_HOME/opencode` or `~/.local/share/opencode` (also on Windows); then `OPENCODE_API_KEY` | `openCodeGoCredentialsPath` (`opencode.db` or `auth.json`) |

Sign in with the official clients first. Grok, Cursor, Antigravity and OpenCode Go start disabled. Select only the services you want monitored. The dashboard skips usage queries and credential reads for disabled services. A combined X subscription is represented once.

### Sessions and recovery

- For Codex and Antigravity, a local credential file change can trigger a fresh check after an authentication failure. Failed API calls and Antigravity credential failures get up to three additional attempts at roughly 10, 30 and 120 seconds. Rate limits keep their own cooldown.
- The dashboard can ask the official Grok CLI to renew its own session. Cursor uses the existing CLI or desktop session. For OpenCode Go, use the login saved by `opencode auth login`.
- Antigravity can refresh expired access in memory using locally available OAuth client information. On Linux, set `antigravityCredentialsPath` to `agy-file:<account email>` to use a file-backed login with a recent `agy` and GNU timeout. The account must match before and after the query.
- Claude Code can renew its own session through a bounded CLI status check. No model prompt is sent. A custom profile must match the native credential location. Use the official client to renew manually if needed.

### Local state

Config path by platform:

| Platform | Path |
| --- | --- |
| Windows | `%APPDATA%\AiUsageDashboard\config.json` |
| Linux | `~/.config/AiUsageDashboard/config.json` |
| macOS | `~/Library/Application Support/AiUsageDashboard/config.json` |

The DeepSeek password field is write-only. Leaving it empty keeps the stored key. A saved key is plain text in the local configuration. Use the environment variable instead if preferred. Keep state, diagnostics and credentials private. The dashboard hides cached percentages after their reset deadline until a new sample arrives.

Press F5 to refresh or select a focused poster to retry one service. Turning off motion sets a minimum automatic refresh interval of 15 minutes. News and reset announcements use separate schedules.

## Launch options

| Argument | Behavior |
| --- | --- |
| none | Uses saved `windowMode` (`normal` by default) |
| `--fullscreen` | Borderless fullscreen, `Esc` exits |
| `--judge-demo` | Offline synthetic demo, no normal config, credential, cache, or provider access |
| `/s` or `-s` | Fullscreen, always on top, and exits on real input after a short arming delay |
| `--config` or `/c` | Opens `config.json` and exits |
| `/p <HWND>` | Windows screensaver preview, intentionally exits without rendering |

Task Scheduler is the recommended idle-launch method:

```powershell
.\install-idle-task.ps1 -IdleMinutes 10
.\install-idle-task.ps1 -Remove
```

The script prefers an installed executable under `%LOCALAPPDATA%`, then falls
back to the release build. Use `-ExePath` when the executable lives elsewhere.

The `.scr` integration is experimental because WebView2 is not embedded in the
small Windows Settings preview pane:

```powershell
.\install-screensaver.ps1 -TimeoutSeconds 900
.\install-screensaver.ps1 -Remove
```

The installer backs up the current user's screensaver registry values and only
restores them if AI Usage Dashboard is still the selected screensaver when it is
removed.

## Omarchy / Hyprland

Omarchy is Arch-based, so `install-linux.sh` installs the AppImage (no `dpkg`).
That AppImage embeds Ubuntu WebKit. On Hyprland the bundled webview often dies
on EGL (blank window). HiDPI panels with `xwayland:force_zero_scaling` (Omarchy
default) also draw CSS pixels at 1× unless GTK is told the scale, so type looks
tiny.

Install host WebKit if needed (`webkit2gtk-4.1` and `gtk3` are usually already
present), extract the AppImage, and launch the binary against the **system**
libraries:

```sh
# after install-linux.sh
appimage="$HOME/.local/bin/ai-usage-dashboard.AppImage"
root="$HOME/.local/share/ai-usage-dashboard"
mkdir -p "$root"
cd "$root"
"$appimage" --appimage-extract

# HiDPI: use the scale from `hyprctl monitors` (often 2). On 1× omit GDK_SCALE.
cat > "$HOME/.local/bin/ai-usage-dashboard" <<'EOF'
#!/bin/sh
export DISPLAY="${DISPLAY:-:0}"
export GDK_BACKEND="${GDK_BACKEND:-x11}"
export GDK_SCALE="${GDK_SCALE:-2}"
export GDK_DPI_SCALE="${GDK_DPI_SCALE:-1}"
export WEBKIT_DISABLE_DMABUF_RENDERER="${WEBKIT_DISABLE_DMABUF_RENDERER:-1}"
export LD_LIBRARY_PATH="/usr/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
bin="$HOME/.local/share/ai-usage-dashboard/squashfs-root/usr/bin/ai-usage-dashboard"
if [ -x "$bin" ]; then
  exec "$bin" "$@"
fi
exec "$HOME/.local/bin/ai-usage-dashboard.AppImage" "$@"
EOF
chmod 755 "$HOME/.local/bin/ai-usage-dashboard"
ai-usage-dashboard
```

This is a user-level launcher only. It does not change Hyprland or Omarchy
desktop settings. XWayland
`:0` is the path that works. More packaging notes: [packaging/linux/README.md](../packaging/linux/README.md).
