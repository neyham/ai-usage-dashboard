//! Antigravity Gemini quota fetcher. Credentials are read from the official
//! `agy` CLI OAuth file or, when that file is absent, from the OS keyring
//! entry `agy` writes (`service=gemini`, `account=antigravity`). They are
//! never sent to the renderer. An expired access token may be refreshed in
//! memory through Google's token endpoint. The OAuth client is never baked
//! into this repository: it comes from `ANTIGRAVITY_OAUTH_CLIENT_ID` /
//! `ANTIGRAVITY_OAUTH_CLIENT_SECRET`, `client_id`/`client_secret` on the local
//! login JSON, or a scan of an installed `agy` / Antigravity.app (same approach
//! as CodexBar). The dashboard does not write the credential file or keyring item.
//! Quota endpoints are not public APIs, so incompatible responses degrade to
//! last-known-good sanitized data.

use super::{require_success, send, send_with_one_retry, FetchError, MSG_LOGIN_REQUIRED};
use crate::config::Config;
use crate::models::{AntigravityQuotaGroup, AntigravityService};
use crate::util::{clamp_percent, local_label, parse_datetime_str};
#[cfg(not(windows))]
use anyhow::anyhow;
use anyhow::{bail, Context};
use chrono::{DateTime, Utc};
use reqwest::{Client, RequestBuilder};
use serde_json::Value;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration as StdDuration, Instant};

// The unprefixed cloudcode-pa host returns dummy Gemini remainingFraction
// values (often 1.0 / ~2% used). Antigravity / CodexBar / agy use the daily-
// prefixed host for the real group limits.
const QUOTA_URL: &str =
    "https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary";
const ASSIST_URL: &str = "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
/// The quota summary returns only the groups the calling client version knows:
/// a bare `antigravity` agent gets just Claude and GPT (since 2026-10-16),
/// while recent `antigravity/cli/<version>` requests the current Gemini 4
/// lineup and any active model-specific groups. The installed `agy --version`
/// is sent when newer than this floor.
const AGY_CLI_VERSION_FLOOR: [u64; 3] = [1, 5, 28];
const AGY_VERSION_TIMEOUT: StdDuration = StdDuration::from_secs(3);
const AGY_VERSION_TTL: StdDuration = StdDuration::from_secs(6 * 60 * 60);
const AGY_VERSION_RETRY: StdDuration = StdDuration::from_secs(10 * 60);
const MAX_AGY_VERSION_BYTES: usize = 512;
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const LOGIN_REQUIRED: &str = MSG_LOGIN_REQUIRED;
pub(crate) const SESSION_EXPIRED: &str = "SESSION EXPIRED";
const AUTH_READ_TIMEOUT: StdDuration = StdDuration::from_secs(16);
#[cfg(not(windows))]
const KEYRING_TIMEOUT: StdDuration = StdDuration::from_secs(8);
const TOKEN_EXPIRY_MARGIN_SECS: i64 = 60;
const MAX_AUTH_BYTES: usize = 64 * 1024;
const MAX_OAUTH_ARTIFACT_BYTES: u64 = 512 * 1024 * 1024;
const OAUTH_SCAN_CHUNK: usize = 1024 * 1024;
const OAUTH_SCAN_OVERLAP: usize = 160;
const OAUTH_SECRET_PREFIX: &str = "GOCSPX-";
const OAUTH_SECRET_BODY_MIN: usize = 20;
const OAUTH_SECRET_BODY_MAX: usize = 40;
const OAUTH_SECRET_BODY_GUESSES: &[usize] = &[28, 24, 32, 36];
const OAUTH_PAIR_CARTESIAN_MAX: usize = 16;
const KEYRING_SERVICE: &str = "gemini";
const KEYRING_ACCOUNT: &str = "antigravity";
#[cfg(not(windows))]
const HELPER_NOT_FOUND_EXIT_CODE: i32 = 44;
#[cfg(target_os = "linux")]
const LINUX_SECRET_TOOL_MISSING_EXIT_CODE: i32 = 1;
#[cfg(target_os = "linux")]
const LINUX_LIBSECRET_MISSING_EXIT_CODE: i32 = 2;
#[cfg(target_os = "linux")]
const LINUX_KEYRING_PY: &str = r#"
import sys
try:
    import gi
    gi.require_version("Secret", "1")
    from gi.repository import Secret
except Exception:
    sys.exit(2)
schema = Secret.Schema.new(
    "org.freedesktop.Secret.Generic",
    Secret.SchemaFlags.NONE,
    {
        "service": Secret.SchemaAttributeType.STRING,
        "username": Secret.SchemaAttributeType.STRING,
    },
)
value = Secret.password_lookup_sync(
    schema,
    {"service": "gemini", "username": "antigravity"},
    None,
)
if not value:
    sys.exit(2)
sys.stdout.write(value)
"#;

#[derive(Clone, Debug, PartialEq, Eq)]
struct OAuthClient {
    client_id: String,
    client_secret: String,
}

struct AntigravityAuth {
    access_token: String,
    refresh_token: Option<String>,
    expires_at: Option<DateTime<Utc>>,
    oauth_client_id: Option<String>,
    oauth_client_secret: Option<String>,
}

enum AuthState {
    Active(AntigravityAuth),
    Expired,
}

#[derive(Debug)]
enum AuthError {
    Missing,
    Invalid,
}

impl From<AuthError> for FetchError {
    fn from(error: AuthError) -> Self {
        match error {
            AuthError::Missing => FetchError::Auth {
                message: LOGIN_REQUIRED,
            },
            AuthError::Invalid => FetchError::Auth {
                message: super::MSG_CREDENTIAL_ERROR,
            },
        }
    }
}

// Linux: agy-file:<email> uses the official CLI's own refresh and quota logic.
// Pin file storage on each child, since the desktop keyring may hold a different account.
#[cfg(target_os = "linux")]
fn cli_usage(email: &str) -> Result<AntigravityService, FetchError> {
    let cli = which_command("agy").context("agy not found")?;
    let run = |args: &[&str]| {
        Command::new("/usr/bin/timeout")
            .args(["-k", "2", "18"])
            .arg(&cli)
            .args(args)
            .env("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "1")
            // File selection alone still lets background refresh reach the
            // desktop Secret Service. Restrict only these CLI subprocesses.
            .env("DBUS_SESSION_BUS_ADDRESS", "unix:path=/dev/null")
            .stdin(Stdio::null())
            .output()
            .context("launch agy")
    };
    checked_usage(email, run)
}

#[cfg(any(target_os = "linux", test))]
fn checked_usage(
    email: &str,
    run: impl Fn(&[&str]) -> anyhow::Result<std::process::Output>,
) -> Result<AntigravityService, FetchError> {
    if !email.contains('@') || email.chars().any(char::is_whitespace) {
        return Err(FetchError::Auth {
            message: super::MSG_CREDENTIAL_ERROR,
        });
    }
    let verify = || -> Result<(), FetchError> {
        let result = run(&["login", "--status"])?;
        let status = String::from_utf8_lossy(&result.stdout);
        let err = String::from_utf8_lossy(&result.stderr);
        if !result.status.success() {
            if [status.as_ref(), err.as_ref()]
                .iter()
                .any(|s| s.contains("not signed in"))
            {
                return Err(FetchError::Auth {
                    message: MSG_LOGIN_REQUIRED,
                });
            }
            return Err(anyhow::anyhow!("agy account check failed").into());
        }
        let expected = format!("Signed in as {email} (Google OAuth).");
        if !status
            .lines()
            .chain(err.lines())
            .any(|line| line.trim().eq_ignore_ascii_case(&expected))
        {
            return Err(FetchError::Auth {
                message: "ACCOUNT MISMATCH",
            });
        }
        Ok(())
    };
    verify()?;
    let output = run(&["usage", "--json"])?;
    if !output.status.success() {
        return Err(anyhow::anyhow!("agy usage failed").into());
    }
    verify()?;
    let usage: Value = serde_json::from_slice(&output.stdout).context("parse agy output")?;
    if usage["status"] != "SUCCESS" || usage["command"]["name"] != "usage" {
        return Err(anyhow::anyhow!("agy usage did not succeed").into());
    }
    let groups = usage
        .pointer("/command/data/groups")
        .and_then(Value::as_array)
        .context("agy quota groups missing")?;
    let mut summary = Vec::new();
    for group in groups {
        let mut buckets = Vec::new();
        for bucket in group["buckets"].as_array().into_iter().flatten() {
            let Some(remaining) = bucket["remaining_fraction"].as_f64() else {
                continue;
            };
            if !(0.0..=1.0).contains(&remaining) {
                return Err(anyhow::anyhow!("invalid agy remaining fraction").into());
            }
            buckets.push(serde_json::json!({
                "bucketId": bucket["id"], "window": bucket["window"],
                "remainingFraction": remaining, "resetTime": bucket["reset_time"],
            }));
        }
        summary.push(serde_json::json!({"displayName": group["name"], "buckets": buckets}));
    }
    Ok(parse_usage(
        &serde_json::json!({"groups":summary}).to_string(),
    )?)
}

pub async fn fetch(config: &Config, client: &Client) -> Result<AntigravityService, FetchError> {
    let configured = config.antigravity_credentials_path.trim().to_string();
    #[cfg(target_os = "linux")]
    if let Some(email) = configured.strip_prefix("agy-file:") {
        let email = email.to_owned();
        return tokio::task::spawn_blocking(move || cli_usage(&email))
            .await
            .context("agy quota task")?;
    }
    let mut auth = match read_auth(configured).await {
        Ok(AuthState::Active(auth)) => auth,
        Ok(AuthState::Expired) => {
            return Err(FetchError::Auth {
                message: SESSION_EXPIRED,
            });
        }
        Err(error) => return Err(error.into()),
    };

    if needs_refresh(&auth) {
        auth = match remembered_access(&auth, Utc::now()) {
            Some(fresh) => fresh,
            None => refresh_access_token(client, auth).await?,
        };
    }

    let quota = send_with_one_retry(|| quota_request(client, &auth.access_token))
        .await
        .map_err(FetchError::Other)?;
    if quota.status == 401 && auth.refresh_token.is_some() {
        auth = refresh_access_token(client, auth).await?;
        let retry = send_with_one_retry(|| quota_request(client, &auth.access_token))
            .await
            .map_err(FetchError::Other)?;
        require_success(&retry, "Antigravity quota")?;
        return service_from_quota_and_plan(client, &auth.access_token, &retry.body).await;
    }
    require_success(&quota, "Antigravity quota")?;
    service_from_quota_and_plan(client, &auth.access_token, &quota.body).await
}

async fn service_from_quota_and_plan(
    client: &Client,
    access_token: &str,
    quota_body: &str,
) -> Result<AntigravityService, FetchError> {
    let mut service = parse_usage(quota_body).map_err(FetchError::Other)?;
    if let Ok(Some(plan)) = fetch_plan(client, access_token).await {
        service.plan = Some(plan);
    }
    Ok(service)
}

static AGY_VERSION_CACHE: Mutex<Option<(Instant, StdDuration, String)>> = Mutex::new(None);

fn quota_user_agent() -> String {
    let version = cached_agy_cli_version();
    format!(
        "ai-usage-dashboard/{} antigravity/cli/{version}",
        env!("CARGO_PKG_VERSION")
    )
}

fn cached_agy_cli_version() -> String {
    let mut cache = AGY_VERSION_CACHE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((captured_at, ttl, cached)) = cache.as_ref() {
        if captured_at.elapsed() < *ttl {
            return cached.clone();
        }
    }
    let installed = probe_installed_agy_version();
    let version = agy_version_to_send(installed);
    let ttl = if installed.is_some() {
        AGY_VERSION_TTL
    } else {
        AGY_VERSION_RETRY
    };
    *cache = Some((Instant::now(), ttl, version.clone()));
    version
}

fn agy_version_to_send(installed: Option<[u64; 3]>) -> String {
    let [major, minor, patch] = installed.map_or(AGY_CLI_VERSION_FLOOR, |version| {
        version.max(AGY_CLI_VERSION_FLOOR)
    });
    format!("{major}.{minor}.{patch}")
}

fn parse_agy_version(text: &str) -> Option<[u64; 3]> {
    for token in text.split_whitespace() {
        let trimmed = token.trim_start_matches('v');
        let mut parts = trimmed.split('.');
        let (Some(a), Some(b), Some(c)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let c_num = c.split(|ch: char| !ch.is_ascii_digit()).next()?;
        if let (Ok(major), Ok(minor), Ok(patch)) = (a.parse(), b.parse(), c_num.parse()) {
            return Some([major, minor, patch]);
        }
    }
    None
}

fn probe_installed_agy_version() -> Option<[u64; 3]> {
    let bin = which_command("agy").or_else(|| {
        dirs::home_dir()
            .map(|home| {
                home.join(".local")
                    .join("bin")
                    .join(if cfg!(windows) { "agy.exe" } else { "agy" })
            })
            .filter(|path| path.is_file())
    })?;
    let mut cmd = Command::new(bin);
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_command_window(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let deadline = Instant::now() + AGY_VERSION_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    return None;
                }
                let mut buf = Vec::new();
                if let Some(stdout) = child.stdout.take() {
                    let _ = stdout
                        .take(MAX_AGY_VERSION_BYTES as u64)
                        .read_to_end(&mut buf);
                }
                return parse_agy_version(&String::from_utf8_lossy(&buf));
            }
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(StdDuration::from_millis(25));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(windows)]
fn hide_command_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_command_window(_command: &mut Command) {}

fn quota_request(client: &Client, token: &str) -> RequestBuilder {
    client
        .post(QUOTA_URL)
        .bearer_auth(token)
        .header("Accept", "application/json")
        .header("User-Agent", quota_user_agent())
        .json(&serde_json::json!({}))
}

fn assist_request(client: &Client, token: &str) -> RequestBuilder {
    client
        .post(ASSIST_URL)
        .bearer_auth(token)
        .header("Accept", "application/json")
        .header("User-Agent", "antigravity")
        .json(&serde_json::json!({
            "metadata": {
                "ideType": "ANTIGRAVITY",
                "platform": "PLATFORM_UNSPECIFIED",
                "pluginType": "GEMINI"
            }
        }))
}

async fn fetch_plan(client: &Client, token: &str) -> anyhow::Result<Option<String>> {
    let resp = send(assist_request(client, token)).await?;
    if !resp.is_success() {
        return Ok(None);
    }
    Ok(parse_plan(&resp.body))
}

pub(crate) fn parse_usage(body: &str) -> anyhow::Result<AntigravityService> {
    let root: Value = serde_json::from_str(body).context("parse Antigravity quota summary")?;
    let groups = root
        .get("groups")
        .or_else(|| root.get("response").and_then(|value| value.get("groups")))
        .and_then(Value::as_array)
        .context("Antigravity quota summary missing groups")?;

    let gemini_index = groups.iter().position(group_is_primary_gemini).or_else(|| {
        groups.iter().position(|group| {
            !group_is_claude(group)
                && (group_is_gemini(group.get("displayName").and_then(Value::as_str))
                    || group
                        .get("buckets")
                        .and_then(Value::as_array)
                        .is_some_and(|buckets| buckets.iter().any(bucket_is_gemini)))
        })
    });
    let claude_index = groups
        .iter()
        .enumerate()
        .find(|(idx, group)| Some(*idx) != gemini_index && group_is_claude(group))
        .map(|(idx, _)| idx);

    let extract_windows = |group: &Value| {
        let buckets = group.get("buckets").and_then(Value::as_array);
        let five = buckets.and_then(|list| list.iter().find(|bucket| bucket_window(bucket, "5h")));
        let weekly =
            buckets.and_then(|list| list.iter().find(|bucket| bucket_window(bucket, "weekly")));
        (
            five.and_then(used_percent),
            weekly.and_then(used_percent),
            five.and_then(|bucket| bucket.get("resetTime"))
                .and_then(local_label),
            weekly
                .and_then(|bucket| bucket.get("resetTime"))
                .and_then(local_label),
        )
    };

    let (five_hour_percent, seven_day_percent, five_hour_reset_local, seven_day_reset_local) =
        gemini_index
            .and_then(|idx| groups.get(idx))
            .map(extract_windows)
            .unwrap_or((None, None, None, None));

    let (
        claude_five_hour_percent,
        claude_seven_day_percent,
        claude_five_hour_reset_local,
        claude_seven_day_reset_local,
    ) = claude_index
        .and_then(|idx| groups.get(idx))
        .map(extract_windows)
        .unwrap_or((None, None, None, None));

    // Any remaining server-reported quota groups (such as model-specific pools
    // like Gemini 4 Carbon / Neon / Orchestrator) are preserved dynamically so
    // model lineup changes do not require backend schema churn.
    let mut extra_groups = Vec::new();
    for (idx, group) in groups.iter().enumerate() {
        if Some(idx) == gemini_index || Some(idx) == claude_index {
            continue;
        }
        let (five_pct, seven_pct, five_reset, seven_reset) = extract_windows(group);
        if five_pct.is_none() && seven_pct.is_none() {
            continue;
        }
        let Some(label) = extra_group_label(group) else {
            continue;
        };
        extra_groups.push(AntigravityQuotaGroup {
            label,
            five_hour_percent: five_pct,
            seven_day_percent: seven_pct,
            five_hour_reset_local: five_reset,
            seven_day_reset_local: seven_reset,
        });
    }

    if [
        five_hour_percent,
        seven_day_percent,
        claude_five_hour_percent,
        claude_seven_day_percent,
    ]
    .iter()
    .all(Option::is_none)
        && extra_groups.is_empty()
    {
        bail!("Antigravity quota summary has no usable usage windows");
    }

    Ok(AntigravityService {
        status: "NOMINAL".into(),
        from_cache: false,
        data_may_be_stale: false,
        plan: parse_plan(body),
        five_hour_percent,
        seven_day_percent,
        five_hour_reset_local,
        seven_day_reset_local,
        claude_five_hour_percent,
        claude_seven_day_percent,
        claude_five_hour_reset_local,
        claude_seven_day_reset_local,
        extra_groups,
    })
}

fn parse_plan(body: &str) -> Option<String> {
    let root: Value = serde_json::from_str(body).ok()?;
    let current = tier_label(root.get("currentTier"));
    let paid = tier_label(root.get("paidTier"));
    let nested = first_plan_in_value(&root);
    match (current, paid, nested) {
        (_, Some(paid), _) if paid != "Free" => Some(paid.to_string()),
        (Some(current), _, _) if current != "Free" => Some(current.to_string()),
        (_, _, Some(nested)) if nested != "Free" => Some(nested.to_string()),
        (Some(current), _, _) => Some(current.to_string()),
        (_, Some(paid), _) => Some(paid.to_string()),
        (_, _, Some(nested)) => Some(nested.to_string()),
        _ => None,
    }
}

fn first_plan_in_value(value: &Value) -> Option<&'static str> {
    match value {
        Value::String(text) => canonical_plan_label(text),
        Value::Object(map) => {
            for key in ["name", "id", "tier", "tierId", "displayName"] {
                if let Some(label) = map.get(key).and_then(first_plan_in_value) {
                    return Some(label);
                }
            }
            map.values().find_map(first_plan_in_value)
        }
        Value::Array(items) => items.iter().find_map(first_plan_in_value),
        _ => None,
    }
}

fn tier_label(tier: Option<&Value>) -> Option<&'static str> {
    let tier = tier?;
    tier.get("name")
        .and_then(Value::as_str)
        .and_then(canonical_plan_label)
        .or_else(|| {
            tier.get("id")
                .and_then(Value::as_str)
                .and_then(canonical_plan_label)
        })
}

fn canonical_plan_label(value: &str) -> Option<&'static str> {
    match value.trim().to_ascii_lowercase().replace('_', "-").as_str() {
        // Product name, not a subscription. Paid labels come from paidTier.
        "antigravity" => None,
        "free" | "free-tier" | "free tier" | "legacy" | "legacy-tier" => Some("Free"),
        "google ai pro" | "ai pro" | "pro" | "standard" | "standard-tier" => Some("Google AI Pro"),
        "google ai ultra" | "ai ultra" | "ultra" | "premium" | "premium-tier" => {
            Some("Google AI Ultra")
        }
        _ => None,
    }
}

fn group_is_primary_gemini(group: &Value) -> bool {
    let name = group
        .get("displayName")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let generic_gemini_name = name == "gemini"
        || name == "gemini models"
        || name == "gemini pro"
        || name == "gemini flash";
    let has_generic_gemini_bucket =
        group
            .get("buckets")
            .and_then(Value::as_array)
            .is_some_and(|buckets| {
                buckets.iter().any(|bucket| {
                    let id = bucket
                        .get("bucketId")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_ascii_lowercase();
                    id == "gemini-weekly" || id == "gemini-5h"
                })
            });
    generic_gemini_name || has_generic_gemini_bucket
}

fn group_is_claude(group: &Value) -> bool {
    group
        .get("displayName")
        .and_then(Value::as_str)
        .is_some_and(|name| {
            let lower = name.to_ascii_lowercase();
            lower.contains("claude") || lower.contains("gpt")
        })
}

fn extra_group_label(group: &Value) -> Option<String> {
    let raw = group
        .get("displayName")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .or_else(|| {
            group
                .get("buckets")
                .and_then(Value::as_array)
                .and_then(|buckets| buckets.first())
                .and_then(|bucket| bucket.get("bucketId"))
                .and_then(Value::as_str)
        })?;
    let tokens: Vec<&str> = raw
        .split(|ch: char| !ch.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect();
    if tokens.is_empty() {
        return None;
    }
    // Strip leading "Gemini" / version numbers (e.g. "Gemini 4 Carbon" -> "CARBON").
    let mut start = 0;
    while start < tokens.len() {
        let lower = tokens[start].to_ascii_lowercase();
        if lower == "gemini" || lower.chars().all(|ch| ch.is_ascii_digit()) {
            start += 1;
        } else {
            break;
        }
    }
    let slice = if start < tokens.len() {
        &tokens[start..]
    } else {
        &tokens[..]
    };
    let joined = slice
        .iter()
        .filter(|part| !part.eq_ignore_ascii_case("models") && !part.eq_ignore_ascii_case("model"))
        .copied()
        .collect::<Vec<_>>()
        .join(" ");
    let label = if joined.is_empty() {
        tokens.join(" ")
    } else {
        joined
    };
    let clean: String = label
        .chars()
        .take(16)
        .collect::<String>()
        .trim()
        .to_ascii_uppercase();
    (!clean.is_empty()).then_some(clean)
}

fn group_is_gemini(name: Option<&str>) -> bool {
    name.is_some_and(|value| value.to_ascii_lowercase().contains("gemini"))
}

fn bucket_is_gemini(bucket: &Value) -> bool {
    bucket
        .get("bucketId")
        .and_then(Value::as_str)
        .is_some_and(|id| id.to_ascii_lowercase().starts_with("gemini"))
}

fn bucket_window(bucket: &Value, window: &str) -> bool {
    let id = bucket
        .get("bucketId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let declared = bucket
        .get("window")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    match window {
        "5h" => declared == "5h" || id.ends_with("-5h") || id.contains("5h"),
        "weekly" => declared == "weekly" || id.ends_with("-weekly") || id.contains("weekly"),
        _ => false,
    }
}

fn used_percent(bucket: &Value) -> Option<f64> {
    let remaining = bucket
        .get("remainingFraction")
        .or_else(|| {
            bucket
                .get("remaining")
                .and_then(|value| value.get("remainingFraction"))
        })
        .and_then(number_value)?;
    if !remaining.is_finite() {
        return None;
    }
    Some(clamp_percent((1.0 - remaining) * 100.0))
}

fn number_value(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_i64().map(|number| number as f64))
        .or_else(|| value.as_u64().map(|number| number as f64))
        .or_else(|| value.as_str()?.trim().parse().ok())
        .filter(|number| number.is_finite())
}

fn needs_refresh(auth: &AntigravityAuth) -> bool {
    match auth.expires_at {
        Some(expires) => expires.timestamp() <= Utc::now().timestamp() + TOKEN_EXPIRY_MARGIN_SECS,
        None => false,
    }
}

/// The last successful in-memory refresh. `agy` only rewrites its login while
/// it runs, so without this every refresh cycle would scan the installed
/// binary for the OAuth client and ask Google for a new token again.
struct RememberedRefresh {
    client: OAuthClient,
    access_token: String,
    expires_at: DateTime<Utc>,
}

static REMEMBERED_REFRESH: Mutex<Option<HashMap<u64, RememberedRefresh>>> = Mutex::new(None);

fn login_fingerprint(refresh_token: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    refresh_token.hash(&mut hasher);
    hasher.finish()
}

fn remembered_for(refresh_token: &str) -> Option<(OAuthClient, String, DateTime<Utc>)> {
    let guard = REMEMBERED_REFRESH.lock().ok()?;
    let map = guard.as_ref()?;
    let entry = map.get(&login_fingerprint(refresh_token))?;
    Some((
        entry.client.clone(),
        entry.access_token.clone(),
        entry.expires_at,
    ))
}

/// A still-valid access token from an earlier refresh of this same login.
fn remembered_access(auth: &AntigravityAuth, now: DateTime<Utc>) -> Option<AntigravityAuth> {
    let refresh = auth.refresh_token.as_deref()?;
    let (client, access_token, expires_at) = remembered_for(refresh)?;
    if expires_at.timestamp() <= now.timestamp() + TOKEN_EXPIRY_MARGIN_SECS {
        return None;
    }
    Some(AntigravityAuth {
        access_token,
        refresh_token: auth.refresh_token.clone(),
        expires_at: Some(expires_at),
        oauth_client_id: Some(client.client_id),
        oauth_client_secret: Some(client.client_secret),
    })
}

fn remember_refresh(refresh_token: &str, client: &OAuthClient, auth: &AntigravityAuth) {
    let Some(expires_at) = auth.expires_at else {
        return;
    };
    let now_ts = Utc::now().timestamp();
    if let Ok(mut guard) = REMEMBERED_REFRESH.lock() {
        let map = guard.get_or_insert_with(HashMap::new);
        map.retain(|_, entry| entry.expires_at.timestamp() > now_ts);
        map.insert(
            login_fingerprint(refresh_token),
            RememberedRefresh {
                client: client.clone(),
                access_token: auth.access_token.clone(),
                expires_at,
            },
        );
    }
}

async fn refresh_access_token(
    client: &Client,
    auth: AntigravityAuth,
) -> Result<AntigravityAuth, FetchError> {
    let refresh = auth
        .refresh_token
        .clone()
        .filter(|token| !token.is_empty())
        .ok_or(FetchError::Auth {
            message: SESSION_EXPIRED,
        })?;

    // The client that worked last time needs no scan of the installed binary.
    let remembered = remembered_for(&refresh).map(|(pair, _, _)| pair);
    let mut tried = 0;
    let mut last_answer = String::new();
    if let Some(pair) = &remembered {
        match refresh_with_client(client, &auth, &refresh, pair).await? {
            Ok(fresh) => return Ok(fresh),
            Err(answer) => (tried, last_answer) = (tried + 1, answer),
        }
    }

    let clients = resolve_oauth_clients(&auth);
    for pair in clients
        .iter()
        .filter(|pair| Some(*pair) != remembered.as_ref())
    {
        match refresh_with_client(client, &auth, &refresh, pair).await? {
            Ok(fresh) => return Ok(fresh),
            Err(answer) => (tried, last_answer) = (tried + 1, answer),
        }
    }

    crate::diag::detail(
        "antigravity",
        &if tried == 0 {
            "token refresh skipped: no OAuth client found (is agy installed and on PATH?)".into()
        } else {
            format!(
                "token refresh rejected for all {tried} OAuth client candidates; last answer: {last_answer}"
            )
        },
    );
    Err(FetchError::Auth {
        message: SESSION_EXPIRED,
    })
}

/// The inner `Err` means Google rejected this client or the request, so the
/// next candidate may still work. It carries the HTTP status and Google's
/// error code for the diagnostic log, never the response body.
async fn refresh_with_client(
    client: &Client,
    auth: &AntigravityAuth,
    refresh: &str,
    pair: &OAuthClient,
) -> Result<Result<AntigravityAuth, String>, FetchError> {
    let resp = send(
        client
            .post(TOKEN_URL)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .form(&[
                ("client_id", pair.client_id.as_str()),
                ("client_secret", pair.client_secret.as_str()),
                ("refresh_token", refresh),
                ("grant_type", "refresh_token"),
            ]),
    )
    .await
    .map_err(FetchError::Other)?;
    if !resp.is_success() {
        return Ok(Err(refresh_rejection(resp.status, &resp.body)));
    }
    let root: Value = serde_json::from_str(&resp.body).map_err(|_| FetchError::Auth {
        message: SESSION_EXPIRED,
    })?;
    let access = root
        .get("access_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|token| !token.is_empty())
        .ok_or(FetchError::Auth {
            message: SESSION_EXPIRED,
        })?;
    let expires_in = root
        .get("expires_in")
        .and_then(Value::as_i64)
        .unwrap_or(3500);
    let fresh = AntigravityAuth {
        access_token: access.to_string(),
        refresh_token: auth.refresh_token.clone(),
        expires_at: Some(Utc::now() + chrono::Duration::seconds(expires_in)),
        oauth_client_id: Some(pair.client_id.clone()),
        oauth_client_secret: Some(pair.client_secret.clone()),
    };
    remember_refresh(refresh, pair, &fresh);
    Ok(Ok(fresh))
}

/// "HTTP 401 invalid_client": the status plus Google's short error code, when
/// it is one.
fn refresh_rejection(status: u16, body: &str) -> String {
    let code = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|root| root.get("error")?.as_str().map(str::to_string))
        .filter(|code| {
            !code.is_empty()
                && code.len() <= 40
                && code.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
        });
    match code {
        Some(code) => format!("HTTP {status} {code}"),
        None => format!("HTTP {status}"),
    }
}

fn json_nonempty(objects: [&Value; 2], keys: &[&str]) -> Option<String> {
    for object in objects {
        for key in keys {
            if let Some(value) = object
                .get(*key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|value| !value.is_empty())
            {
                return Some(value.to_string());
            }
        }
    }
    None
}

fn env_oauth_client() -> Option<OAuthClient> {
    let client_id = std::env::var("ANTIGRAVITY_OAUTH_CLIENT_ID")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())?;
    let client_secret = std::env::var("ANTIGRAVITY_OAUTH_CLIENT_SECRET")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())?;
    Some(OAuthClient {
        client_id,
        client_secret,
    })
}

fn resolve_oauth_clients(auth: &AntigravityAuth) -> Vec<OAuthClient> {
    let mut clients = Vec::new();
    if let Some(client) = env_oauth_client() {
        push_unique_client(&mut clients, client);
    }
    if let (Some(client_id), Some(client_secret)) = (
        auth.oauth_client_id.clone(),
        auth.oauth_client_secret.clone(),
    ) {
        push_unique_client(
            &mut clients,
            OAuthClient {
                client_id,
                client_secret,
            },
        );
    }
    for client in discover_oauth_clients() {
        push_unique_client(&mut clients, client);
    }
    clients
}

fn push_unique_client(clients: &mut Vec<OAuthClient>, client: OAuthClient) {
    if !clients.iter().any(|existing| existing == &client) {
        clients.push(client);
    }
}

fn discover_oauth_clients() -> Vec<OAuthClient> {
    let mut clients = Vec::new();
    for path in oauth_artifact_candidates() {
        for client in oauth_clients_from_artifact(&path) {
            push_unique_client(&mut clients, client);
        }
    }
    clients
}

fn oauth_artifact_candidates() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(path) = which_command("agy") {
        paths.push(path);
    }
    if let Some(path) = which_command("antigravity-cli") {
        paths.push(path);
    }
    if let Some(home) = dirs::home_dir() {
        paths.push(home.join(".local").join("bin").join("agy"));
        paths.push(home.join("Applications").join("Antigravity.app"));
    }
    paths.extend(installed_antigravity_artifacts());
    paths
}

fn installed_antigravity_artifacts() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let mut paths = Vec::new();
        let roots = [
            PathBuf::from("/Applications"),
            dirs::home_dir().unwrap_or_default().join("Applications"),
        ];
        let relatives = [
            "Contents/Resources/app/extensions/antigravity/bin/language_server_macos_arm",
            "Contents/Resources/app/extensions/antigravity/bin/language_server_macos_x64",
            "Contents/Resources/app/extensions/antigravity/bin/language_server_macos",
            "Contents/Resources/app/out/main.js",
            "Contents/Resources/bin/language_server",
            "Contents/Resources/bin/agy",
            "Contents/MacOS/agy",
        ];
        for root in roots {
            let bundle = root.join("Antigravity.app");
            for relative in relatives {
                paths.push(bundle.join(relative));
            }
        }
        paths.push(PathBuf::from("/opt/homebrew/bin/agy"));
        paths.push(PathBuf::from("/usr/local/bin/agy"));
        paths
    }
    #[cfg(target_os = "linux")]
    {
        let mut paths = vec![
            PathBuf::from("/usr/bin/agy"),
            PathBuf::from("/usr/local/bin/agy"),
            PathBuf::from("/opt/Antigravity/agy"),
        ];
        if let Some(home) = dirs::home_dir() {
            paths.push(home.join(".local").join("bin").join("agy"));
        }
        paths
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Vec::new()
    }
}

fn which_command(name: &str) -> Option<PathBuf> {
    let path_os = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_os) {
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            let exe = dir.join(format!("{name}.exe"));
            if exe.is_file() {
                return Some(exe);
            }
        }
    }
    None
}

fn oauth_clients_from_artifact(path: &Path) -> Vec<OAuthClient> {
    let Ok(meta) = std::fs::metadata(path) else {
        return Vec::new();
    };
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_OAUTH_ARTIFACT_BYTES {
        return Vec::new();
    }
    if meta.len() <= OAUTH_SCAN_CHUNK as u64 {
        let Ok(file) = std::fs::File::open(path) else {
            return Vec::new();
        };
        let mut bytes = Vec::new();
        if file
            .take(MAX_OAUTH_ARTIFACT_BYTES)
            .read_to_end(&mut bytes)
            .is_err()
        {
            return Vec::new();
        }
        return parse_oauth_clients_from_bytes(&bytes);
    }
    scan_oauth_clients_streaming(path)
}

fn scan_oauth_clients_streaming(path: &Path) -> Vec<OAuthClient> {
    let Ok(mut file) = std::fs::File::open(path) else {
        return Vec::new();
    };
    let mut carry = Vec::with_capacity(OAUTH_SCAN_CHUNK + OAUTH_SCAN_OVERLAP);
    let mut buf = vec![0_u8; OAUTH_SCAN_CHUNK];
    let mut client_ids = Vec::new();
    let mut client_secrets = Vec::new();
    loop {
        let Ok(read) = file.read(&mut buf) else {
            return Vec::new();
        };
        if read == 0 {
            break;
        }
        carry.extend_from_slice(&buf[..read]);
        for id in find_ascii_client_ids(&carry) {
            if !client_ids.contains(&id) {
                client_ids.push(id);
            }
        }
        for secret in find_ascii_client_secrets(&carry) {
            if !client_secrets.contains(&secret) {
                client_secrets.push(secret);
            }
        }
        if carry.len() > OAUTH_SCAN_OVERLAP {
            carry.drain(..carry.len() - OAUTH_SCAN_OVERLAP);
        }
    }
    pair_oauth_clients(client_ids, client_secrets)
}

fn parse_oauth_clients_from_bytes(data: &[u8]) -> Vec<OAuthClient> {
    if let Ok(text) = std::str::from_utf8(data) {
        let ids = find_text_client_ids(text);
        let secrets = find_text_client_secrets(text);
        let paired = pair_oauth_clients(ids, secrets);
        if !paired.is_empty() {
            return paired;
        }
    }
    pair_oauth_clients(find_ascii_client_ids(data), find_ascii_client_secrets(data))
}

fn pair_oauth_clients(ids: Vec<String>, secrets: Vec<String>) -> Vec<OAuthClient> {
    let mut clients = Vec::new();
    if ids.is_empty() || secrets.is_empty() {
        return clients;
    }
    let product = ids.len().saturating_mul(secrets.len());
    let cartesian = product <= OAUTH_PAIR_CARTESIAN_MAX || ids.len() != secrets.len();
    if cartesian {
        for client_id in &ids {
            for client_secret in &secrets {
                push_unique_client(
                    &mut clients,
                    OAuthClient {
                        client_id: client_id.clone(),
                        client_secret: client_secret.clone(),
                    },
                );
            }
        }
        return clients;
    }
    for (client_id, client_secret) in ids.into_iter().zip(secrets) {
        push_unique_client(
            &mut clients,
            OAuthClient {
                client_id,
                client_secret,
            },
        );
    }
    clients
}

#[cfg(test)]
fn parse_oauth_client_from_text(text: &str) -> Option<OAuthClient> {
    let client_id = find_text_client_id(text)?;
    let client_secret = find_text_client_secret(text)?;
    Some(OAuthClient {
        client_id,
        client_secret,
    })
}

#[cfg(test)]
fn find_text_client_id(text: &str) -> Option<String> {
    find_text_client_ids(text).into_iter().next()
}

fn find_text_client_ids(text: &str) -> Vec<String> {
    let needle = ".apps.googleusercontent.com";
    let mut search_from = 0;
    let mut found = Vec::new();
    while let Some(rel) = text[search_from..].find(needle) {
        let end = search_from + rel + needle.len();
        let prefix = &text[..search_from + rel];
        let start = prefix
            .rfind(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'))
            .map(|idx| idx + 1)
            .unwrap_or(0);
        let candidate = &text[start..end];
        if let Some(id) = normalize_client_id(candidate) {
            if !found.contains(&id) {
                found.push(id);
            }
        }
        search_from = end;
    }
    found
}

#[cfg(test)]
fn find_text_client_secret(text: &str) -> Option<String> {
    find_text_client_secrets(text).into_iter().next()
}

fn find_text_client_secrets(text: &str) -> Vec<String> {
    let needle = OAUTH_SECRET_PREFIX;
    let mut search_from = 0;
    let mut found = Vec::new();
    while let Some(rel) = text[search_from..].find(needle) {
        let start = search_from + rel;
        let rest = &text[start + needle.len()..];
        let taken = rest
            .chars()
            .take_while(|ch| ch.is_ascii_alphanumeric() || *ch == '_' || *ch == '-')
            .count();
        if taken >= OAUTH_SECRET_BODY_MIN {
            push_secret_variants(&text[start..start + needle.len() + taken], &mut found);
        }
        search_from = start + needle.len();
    }
    found
}

fn find_ascii_client_ids(data: &[u8]) -> Vec<String> {
    let needle = b".apps.googleusercontent.com";
    let mut search_from = 0;
    let mut found = Vec::new();
    while let Some(rel) = find_bytes(&data[search_from..], needle) {
        let end = search_from + rel + needle.len();
        let mut start = search_from + rel;
        while start > 0 {
            let previous = data[start - 1];
            if is_oauth_id_byte(previous) {
                start -= 1;
            } else {
                break;
            }
        }
        if let Ok(candidate) = std::str::from_utf8(&data[start..end]) {
            if let Some(id) = normalize_client_id(candidate) {
                if !found.iter().any(|existing| existing == &id) {
                    found.push(id);
                }
            }
        }
        search_from = end;
    }
    found
}

fn find_ascii_client_secrets(data: &[u8]) -> Vec<String> {
    let needle = b"GOCSPX-";
    let mut search_from = 0;
    let mut found = Vec::new();
    while let Some(rel) = find_bytes(&data[search_from..], needle) {
        let start = search_from + rel;
        let mut end = start + needle.len();
        while end < data.len() && is_oauth_secret_byte(data[end]) {
            end += 1;
        }
        if end >= start + needle.len() + OAUTH_SECRET_BODY_MIN {
            if let Ok(secret) = std::str::from_utf8(&data[start..end]) {
                push_secret_variants(secret, &mut found);
            }
        }
        search_from = start + needle.len();
    }
    found
}

fn normalize_client_id(candidate: &str) -> Option<String> {
    let start = candidate.find(|ch: char| ch.is_ascii_digit())?;
    let trimmed = &candidate[start..];
    is_plausible_client_id(trimmed).then(|| trimmed.to_string())
}

fn is_plausible_client_id(candidate: &str) -> bool {
    candidate.contains('-')
        && candidate.ends_with(".apps.googleusercontent.com")
        && candidate.len() >= 28
        && candidate.len() <= 128
        && candidate
            .chars()
            .next()
            .is_some_and(|ch| ch.is_ascii_digit())
}

fn push_secret_variants(raw: &str, found: &mut Vec<String>) {
    if !raw.starts_with(OAUTH_SECRET_PREFIX) {
        return;
    }
    let body = raw.len() - OAUTH_SECRET_PREFIX.len();
    if body < OAUTH_SECRET_BODY_MIN {
        return;
    }
    // Go binaries pack string literals back to back, so a secret can run into
    // a few trailing identifier bytes (agy 1.4+: 33/36-byte runs around a
    // 28-byte secret). Offer the usual lengths before the raw run.
    for &guess in OAUTH_SECRET_BODY_GUESSES {
        if guess > body {
            continue;
        }
        let candidate = &raw[..OAUTH_SECRET_PREFIX.len() + guess];
        if !found.iter().any(|existing| existing == candidate) {
            found.push(candidate.to_string());
        }
    }
    if body <= OAUTH_SECRET_BODY_MAX && !found.iter().any(|existing| existing == raw) {
        found.push(raw.to_string());
    }
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn is_oauth_id_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
}

fn is_oauth_secret_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'
}

async fn read_auth(configured: String) -> Result<AuthState, AuthError> {
    tokio::time::timeout(
        AUTH_READ_TIMEOUT,
        tokio::task::spawn_blocking(move || load_auth(&configured)),
    )
    .await
    .map_err(|_| AuthError::Invalid)?
    .map_err(|_| AuthError::Invalid)?
}

fn load_auth(configured: &str) -> Result<AuthState, AuthError> {
    let text = if !configured.is_empty() {
        read_configured_text(configured)?
    } else {
        match read_default_text() {
            Ok(text) => text,
            Err(AuthError::Missing) => read_os_keyring_text()?,
            Err(error) => return Err(error),
        }
    };
    parse_auth_text(&text)
}

fn read_configured_text(configured: &str) -> Result<String, AuthError> {
    read_file_limited(Path::new(configured)).map_err(|error| {
        if is_missing_io(&error) {
            AuthError::Missing
        } else {
            AuthError::Invalid
        }
    })
}

fn read_default_text() -> Result<String, AuthError> {
    let path = default_auth_path().ok_or(AuthError::Missing)?;
    read_file_limited(&path).map_err(|error| {
        if is_missing_io(&error) {
            AuthError::Missing
        } else {
            AuthError::Invalid
        }
    })
}

// Mirror fetch(): agy-file: selects an account, never a literal path.
// This probe must not run the CLI, unlock a keyring or read credential data.
fn watched_path(configured: &str) -> Option<PathBuf> {
    let configured = configured.trim();
    if configured.is_empty() || configured.starts_with("agy-file:") {
        default_auth_path()
    } else {
        Some(PathBuf::from(configured))
    }
}

pub(crate) fn auth_modified(config: &Config) -> Option<std::time::SystemTime> {
    let path = watched_path(&config.antigravity_credentials_path)?;
    path.metadata().ok()?.modified().ok()
}

fn default_auth_path() -> Option<PathBuf> {
    Some(
        dirs::home_dir()?
            .join(".gemini")
            .join("antigravity-cli")
            .join("antigravity-oauth-token"),
    )
}

fn parse_auth_text(text: &str) -> Result<AuthState, AuthError> {
    // agy stores the keyring copy through go-keyring, which base64-wraps it.
    let decoded;
    let text = match text.trim().strip_prefix("go-keyring-base64:") {
        Some(encoded) => {
            use base64::Engine;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(encoded.trim())
                .map_err(|_| AuthError::Invalid)?;
            decoded = String::from_utf8(bytes).map_err(|_| AuthError::Invalid)?;
            decoded.as_str()
        }
        None => text,
    };
    let root: Value = serde_json::from_str(text).map_err(|_| AuthError::Invalid)?;
    let token = root.get("token").unwrap_or(&root);
    let access = token
        .get("access_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let refresh = token
        .get("refresh_token")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    let expires_at = token
        .get("expiry")
        .and_then(Value::as_str)
        .and_then(parse_datetime_str);
    let oauth_client_id = json_nonempty([token, &root], &["client_id", "clientId"]);
    let oauth_client_secret = json_nonempty([token, &root], &["client_secret", "clientSecret"]);
    if access.is_none() && refresh.is_none() {
        return Err(AuthError::Missing);
    }
    if let Some(expires) = expires_at {
        if expires.timestamp() <= Utc::now().timestamp() + TOKEN_EXPIRY_MARGIN_SECS {
            if refresh.is_some() {
                // Treat as active so fetch() can refresh in memory.
                return Ok(AuthState::Active(AntigravityAuth {
                    access_token: access.unwrap_or_default(),
                    refresh_token: refresh,
                    expires_at: Some(expires),
                    oauth_client_id: oauth_client_id.clone(),
                    oauth_client_secret: oauth_client_secret.clone(),
                }));
            }
            return Ok(AuthState::Expired);
        }
    }
    let access = access.ok_or(AuthError::Missing)?;
    Ok(AuthState::Active(AntigravityAuth {
        access_token: access,
        refresh_token: refresh,
        expires_at,
        oauth_client_id,
        oauth_client_secret,
    }))
}

fn read_os_keyring_text() -> Result<String, AuthError> {
    #[cfg(target_os = "macos")]
    {
        read_macos_keyring_text()
    }
    #[cfg(target_os = "linux")]
    {
        read_linux_keyring_text()
    }
    #[cfg(windows)]
    {
        read_windows_keyring_text()
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        Err(AuthError::Missing)
    }
}

#[cfg(target_os = "macos")]
fn read_macos_keyring_text() -> Result<String, AuthError> {
    let mut command = Command::new("/usr/bin/security");
    command.args([
        "find-generic-password",
        "-a",
        KEYRING_ACCOUNT,
        "-s",
        KEYRING_SERVICE,
        "-w",
    ]);
    read_helper_password(command)
}

#[cfg(target_os = "linux")]
fn read_linux_keyring_text() -> Result<String, AuthError> {
    match read_secret_tool_password() {
        Ok(text) => Ok(text),
        Err(AuthError::Missing) => read_libsecret_password(),
        Err(error) => Err(error),
    }
}

#[cfg(target_os = "linux")]
fn read_secret_tool_password() -> Result<String, AuthError> {
    let mut command = Command::new("secret-tool");
    command.args([
        "lookup",
        "service",
        KEYRING_SERVICE,
        "username",
        KEYRING_ACCOUNT,
    ]);
    read_helper_password(command)
}

#[cfg(target_os = "linux")]
fn read_libsecret_password() -> Result<String, AuthError> {
    let mut command = Command::new("python3");
    command.args(["-c", LINUX_KEYRING_PY]);
    read_helper_password(command)
}

#[cfg(windows)]
fn read_windows_keyring_text() -> Result<String, AuthError> {
    match read_windows_generic_credential(&format!("{KEYRING_SERVICE}:{KEYRING_ACCOUNT}")) {
        Ok(text) => Ok(text),
        Err(AuthError::Missing) => {
            read_windows_generic_credential(&format!("{KEYRING_ACCOUNT}.{KEYRING_SERVICE}"))
        }
        Err(error) => Err(error),
    }
}

#[cfg(windows)]
fn read_windows_generic_credential(target: &str) -> Result<String, AuthError> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Security::Credentials::{
        CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC,
    };

    let encoded: Vec<u16> = std::ffi::OsStr::new(target)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut credential = std::ptr::null_mut();
    unsafe {
        if CredReadW(
            PCWSTR(encoded.as_ptr()),
            CRED_TYPE_GENERIC,
            0,
            &mut credential,
        )
        .is_err()
            || credential.is_null()
        {
            return Err(AuthError::Missing);
        }
    }
    struct CredGuard(*mut CREDENTIALW);
    impl Drop for CredGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CredFree(self.0 as *const _);
                }
            }
        }
    }
    let guard = CredGuard(credential);
    let cred = unsafe { &*guard.0 };
    let len = cred.CredentialBlobSize as usize;
    if len == 0 || cred.CredentialBlob.is_null() {
        return Err(AuthError::Missing);
    }
    if len > MAX_AUTH_BYTES {
        return Err(AuthError::Invalid);
    }
    let bytes = unsafe { std::slice::from_raw_parts(cred.CredentialBlob, len) };
    String::from_utf8(bytes.to_vec()).map_err(|_| AuthError::Invalid)
}

#[cfg(not(windows))]
fn read_helper_password(command: Command) -> Result<String, AuthError> {
    let output = run_command_capture(command, KEYRING_TIMEOUT).map_err(|error| {
        if is_missing_io(&error) {
            AuthError::Missing
        } else {
            AuthError::Invalid
        }
    })?;
    let text = output.trim();
    if text.is_empty() {
        return Err(AuthError::Missing);
    }
    if text.len() > MAX_AUTH_BYTES {
        return Err(AuthError::Invalid);
    }
    Ok(text.to_string())
}

#[cfg(not(windows))]
fn run_command_capture(mut command: Command, timeout: StdDuration) -> anyhow::Result<String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .context("start Antigravity credential helper")?;
    let stdout = child
        .stdout
        .take()
        .context("capture Antigravity credential helper output")?;
    let reader = std::thread::spawn(move || read_bounded_utf8(stdout));
    let deadline = Instant::now() + timeout;

    let status = loop {
        if let Some(status) = child
            .try_wait()
            .context("poll Antigravity credential helper")?
        {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            bail!("Antigravity credential helper timed out");
        }
        std::thread::sleep(StdDuration::from_millis(25));
    };

    let text = reader
        .join()
        .map_err(|_| anyhow!("join Antigravity credential helper output"))??;
    if !status.success() {
        if helper_status_is_missing(status.code()) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "Antigravity credential helper found no login",
            )
            .into());
        }
        bail!("Antigravity credential helper failed");
    }
    Ok(text)
}

#[cfg(target_os = "macos")]
fn helper_status_is_missing(code: Option<i32>) -> bool {
    matches!(code, Some(HELPER_NOT_FOUND_EXIT_CODE))
}

#[cfg(target_os = "linux")]
fn helper_status_is_missing(code: Option<i32>) -> bool {
    matches!(
        code,
        Some(LINUX_SECRET_TOOL_MISSING_EXIT_CODE)
            | Some(LINUX_LIBSECRET_MISSING_EXIT_CODE)
            | Some(HELPER_NOT_FOUND_EXIT_CODE)
    )
}

#[cfg(all(not(windows), not(target_os = "macos"), not(target_os = "linux")))]
fn helper_status_is_missing(_code: Option<i32>) -> bool {
    false
}

fn read_file_limited(path: &Path) -> anyhow::Result<String> {
    let file = std::fs::File::open(path)
        .with_context(|| format!("read Antigravity auth at {}", path.display()))?;
    read_bounded_utf8(file)
}

fn read_bounded_utf8(reader: impl Read) -> anyhow::Result<String> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_AUTH_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .context("read Antigravity credential data")?;
    if bytes.len() > MAX_AUTH_BYTES {
        bail!("Antigravity credential data exceeds {MAX_AUTH_BYTES} bytes");
    }
    String::from_utf8(bytes).context("Antigravity credential data is not UTF-8")
}

fn is_missing_io(error: &anyhow::Error) -> bool {
    error.chain().any(|cause| {
        cause
            .downcast_ref::<std::io::Error>()
            .is_some_and(|io_error| io_error.kind() == std::io::ErrorKind::NotFound)
    })
}

#[cfg(test)]
mod tests {
    use super::{
        agy_version_to_send, canonical_plan_label, load_auth, parse_agy_version, parse_auth_text,
        parse_plan, parse_usage, quota_user_agent, AuthError, AuthState,
    };
    use chrono::{Duration, Utc};

    #[test]
    fn watch_uses_the_cli_file_or_only_the_explicit_override() {
        let default = super::default_auth_path();
        assert_eq!(super::watched_path(""), default);
        assert_eq!(super::watched_path(" agy-file:user@example.org "), default);
        let path = std::env::temp_dir().join(format!("agy-watch-{}", std::process::id()));
        let config = super::Config {
            antigravity_credentials_path: format!(" {} ", path.display()),
            ..Default::default()
        };
        assert_eq!(
            super::watched_path(&config.antigravity_credentials_path),
            Some(path.clone())
        );
        assert_eq!(super::auth_modified(&config), None);
        let file = std::fs::File::create_new(&path).unwrap();
        let time = file.metadata().unwrap().modified().unwrap();
        drop(file);
        assert_eq!(super::auth_modified(&config), Some(time));
        std::fs::remove_file(path).unwrap();
        assert_eq!(super::auth_modified(&config), None);
    }

    fn cli_response(body: &str) -> anyhow::Result<std::process::Output> {
        Ok(std::process::Output {
            status: std::process::ExitStatus::default(),
            stdout: body.as_bytes().to_vec(),
            stderr: Vec::new(),
        })
    }

    const SIGNED_IN: &str = "Signed in as user@example.org (Google OAuth).";
    const CLI_USAGE: &str = r#"{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[
        {"name":"Gemini Models","buckets":[{"id":"gemini-5h","window":"5h","remaining_fraction":0.75,"reset_time":"2030-01-01T10:00:00Z"}]},
        {"name":"Claude and GPT models","buckets":[{"window":"weekly","remaining_fraction":0}]}
    ]}}}"#;

    #[test]
    fn cli_reads_real_windows_and_preserves_missing_limits() {
        let service = super::checked_usage("user@example.org", |args| {
            cli_response(if args[0] == "login" {
                SIGNED_IN
            } else {
                CLI_USAGE
            })
        })
        .unwrap();
        assert_eq!(service.five_hour_percent, Some(25.0));
        assert!(service.five_hour_reset_local.is_some());
        assert_eq!(service.seven_day_percent, None);
        assert_eq!(service.claude_seven_day_percent, Some(100.0));
        assert!(!service.from_cache);
    }

    #[cfg(unix)]
    #[test]
    fn cli_status_failure_does_not_assume_logout() {
        use std::os::unix::process::ExitStatusExt;
        let check = |message: &str| {
            super::checked_usage("user@example.org", |args| {
                assert_eq!(args, ["login", "--status"]);
                Ok(std::process::Output {
                    status: std::process::ExitStatus::from_raw(1 << 8),
                    stdout: Vec::new(),
                    stderr: message.as_bytes().to_vec(),
                })
            })
        };
        assert!(matches!(
            check("temporary error"),
            Err(super::FetchError::Other(_))
        ));
        assert!(matches!(
            check("not signed in"),
            Err(super::FetchError::Auth {
                message: super::MSG_LOGIN_REQUIRED
            })
        ));
    }

    #[test]
    fn cli_rejects_wrong_account_before_and_after_usage() {
        for changed_at in [0, 2] {
            let count = std::cell::Cell::new(0);
            let result = super::checked_usage("user@example.org", |args| {
                let n = count.get();
                count.set(n + 1);
                cli_response(if n == changed_at {
                    "Signed in as other@example.org (Google OAuth)."
                } else if args[0] == "usage" {
                    CLI_USAGE
                } else {
                    SIGNED_IN
                })
            });
            assert!(matches!(
                result,
                Err(super::FetchError::Auth {
                    message: "ACCOUNT MISMATCH"
                })
            ));
            assert_eq!(count.get(), changed_at + 1);
        }
    }

    #[test]
    fn cli_rejects_invalid_quota_payloads() {
        for body in [
            CLI_USAGE.replace("0.75", "1.5"),
            CLI_USAGE.replace("SUCCESS", "ERROR"),
            "{}".into(),
        ] {
            assert!(
                super::checked_usage("user@example.org", |args| cli_response(
                    if args[0] == "login" { SIGNED_IN } else { &body }
                ))
                .is_err()
            );
        }
    }

    #[test]
    fn parse_usage_reads_gemini_windows_from_remaining_fraction() {
        let service = parse_usage(include_str!("../../../mocks/antigravity_quota_normal.json"))
            .expect("bundled Antigravity fixture");
        assert_eq!(service.status, "NOMINAL");
        assert!((service.five_hour_percent.unwrap_or_default() - 27.0).abs() < 0.01);
        assert!((service.seven_day_percent.unwrap_or_default() - 21.0).abs() < 0.01);
        assert!(service.five_hour_reset_local.is_some());
        assert!(service.seven_day_reset_local.is_some());
        assert_eq!(service.claude_five_hour_percent, Some(0.0));
        assert_eq!(service.claude_seven_day_percent, Some(0.0));
    }

    #[test]
    fn claude_group_is_optional() {
        let service = parse_usage(
            r#"{"groups":[{"displayName":"Gemini Models","buckets":[
                {"bucketId":"gemini-weekly","window":"weekly","remainingFraction":0.5}]}]}"#,
        )
        .expect("Gemini-only quota");
        assert_eq!(service.seven_day_percent, Some(50.0));
        assert_eq!(service.claude_seven_day_percent, None);
    }

    #[test]
    fn claude_only_summary_still_parses() {
        // Live shape from 2026-10-16: the Gemini group is gone from the summary.
        let service = parse_usage(
            r#"{"groups":[{"displayName":"Claude and GPT models","buckets":[
                {"bucketId":"3p-weekly","window":"weekly","remainingFraction":0.553582,
                 "resetTime":"2026-10-20T14:51:38Z"},
                {"bucketId":"3p-5h","window":"5h","remainingFraction":1,
                 "resetTime":"2026-10-16T06:02:39Z"}]}]}"#,
        )
        .expect("claude-only summary");
        assert_eq!(service.five_hour_percent, None);
        assert_eq!(service.seven_day_percent, None);
        assert_eq!(service.claude_seven_day_percent.map(f64::round), Some(45.0));
        assert_eq!(service.claude_five_hour_percent, Some(0.0));
    }

    #[test]
    fn legacy_argon_group_is_preserved_as_extra_group_in_any_order() {
        // Real captured three-group response shape where a separate model group
        // precedes the generic Gemini group.
        let service = parse_usage(
            r#"{"groups":[
              {"displayName":"Gemini 4 Argon","buckets":[
                {"bucketId":"gemini-argon-weekly","window":"weekly",
                 "remainingFraction":0.858625,"resetTime":"2026-10-23T02:13:23Z"}]},
              {"displayName":"Gemini Models","buckets":[
                {"bucketId":"gemini-weekly","window":"weekly","remainingFraction":0.9769,
                 "resetTime":"2026-10-23T01:08:57Z"},
                {"bucketId":"gemini-5h","window":"5h","remainingFraction":0.9433,
                 "resetTime":"2026-10-16T06:08:57Z"}]},
              {"displayName":"Claude and GPT models","buckets":[
                {"bucketId":"3p-weekly","window":"weekly","remainingFraction":0.553582,
                 "resetTime":"2026-10-20T14:51:38Z"}]}]}"#,
        )
        .expect("three-group summary");
        assert_eq!(service.seven_day_percent.map(f64::round), Some(2.0));
        assert_eq!(service.five_hour_percent.map(f64::round), Some(6.0));
        assert_eq!(service.claude_seven_day_percent.map(f64::round), Some(45.0));
        assert_eq!(service.extra_groups.len(), 1);
        assert_eq!(service.extra_groups[0].label, "ARGON");
        assert_eq!(
            service.extra_groups[0].seven_day_percent.map(f64::round),
            Some(14.0)
        );
        assert!(service.extra_groups[0].seven_day_reset_local.is_some());
    }

    #[test]
    fn future_extra_model_groups_preserve_distinct_labels() {
        let service = parse_usage(
            r#"{"groups":[
              {"displayName":"Gemini Models","buckets":[
                {"bucketId":"gemini-weekly","window":"weekly","remainingFraction":0.90,
                 "resetTime":"2026-10-23T01:08:57Z"}]},
              {"displayName":"Claude Models","buckets":[
                {"bucketId":"claude-weekly","window":"weekly","remainingFraction":0.60,
                 "resetTime":"2026-10-20T14:51:38Z"}]},
              {"displayName":"GPT Models","buckets":[
                {"bucketId":"gpt-weekly","window":"weekly","remainingFraction":0.40,
                 "resetTime":"2026-10-21T14:51:38Z"}]},
              {"displayName":"Gemini 4 Carbon","buckets":[
                {"bucketId":"gemini-carbon-weekly","window":"weekly","remainingFraction":0.25,
                 "resetTime":"2026-10-22T14:51:38Z"}]}]}"#,
        )
        .expect("multi-group summary");
        assert_eq!(service.seven_day_percent.map(f64::round), Some(10.0));
        assert_eq!(service.claude_seven_day_percent.map(f64::round), Some(40.0));
        let labels: Vec<&str> = service
            .extra_groups
            .iter()
            .map(|group| group.label.as_str())
            .collect();
        assert_eq!(labels, vec!["GPT", "CARBON"]);
    }

    #[test]
    fn agy_version_parser_and_floor_work() {
        assert_eq!(parse_agy_version("1.5.28\n"), Some([1, 5, 28]));
        assert_eq!(parse_agy_version("agy v1.6.2-beta"), Some([1, 6, 2]));
        assert_eq!(parse_agy_version("not a version"), None);
        assert_eq!(agy_version_to_send(None), "1.5.28");
        assert_eq!(agy_version_to_send(Some([1, 4, 0])), "1.5.28");
        assert_eq!(agy_version_to_send(Some([1, 6, 1])), "1.6.1");
        assert!(quota_user_agent().contains(" antigravity/cli/"));
    }

    #[test]
    fn go_keyring_wrapped_token_parses() {
        use base64::Engine as _;
        let json = r#"{"token":{"access_token":"ya29.test","refresh_token":"1//r",
            "expiry":"2099-01-01T00:00:00Z"},"auth_method":"consumer"}"#;
        let wrapped = format!(
            "go-keyring-base64:{}",
            base64::engine::general_purpose::STANDARD.encode(json)
        );
        match parse_auth_text(&wrapped) {
            Ok(AuthState::Active(auth)) => assert_eq!(auth.access_token, "ya29.test"),
            _ => panic!("wrapped keyring token should parse"),
        }
    }

    #[test]
    fn parse_usage_rejects_missing_gemini_group() {
        assert!(parse_usage(r#"{"groups":[]}"#).is_err());
        assert!(parse_usage("{}").is_err());
    }

    #[test]
    fn plan_labels_are_allowlisted() {
        assert_eq!(canonical_plan_label("Antigravity"), None);
        assert_eq!(canonical_plan_label("free"), Some("Free"));
        assert_eq!(canonical_plan_label("Google AI Pro"), Some("Google AI Pro"));
        assert_eq!(canonical_plan_label("ultra"), Some("Google AI Ultra"));
        assert_eq!(canonical_plan_label("mystery"), None);
        assert_eq!(
            parse_plan(
                r#"{"currentTier":{"name":"Antigravity"},"paidTier":{"name":"Google AI Pro"}}"#
            )
            .as_deref(),
            Some("Google AI Pro")
        );
        assert_eq!(
            parse_plan(r#"{"currentTier":{"id":"google ai ultra"}}"#).as_deref(),
            Some("Google AI Ultra")
        );
        assert_eq!(
            parse_plan(r#"{"currentTier":{"name":"Antigravity"}}"#).as_deref(),
            None
        );
        assert_eq!(
            parse_plan(r#"{"currentTier":{"name":"legacy"}}"#).as_deref(),
            Some("Free")
        );
    }

    #[test]
    fn expired_access_token_stays_refreshable_without_exposing_refresh_material() {
        let expired = (Utc::now() - Duration::hours(1)).to_rfc3339();
        let state = parse_auth_text(&format!(
            r#"{{"token":{{"access_token":"old","refresh_token":"do-not-keep","expiry":"{expired}"}}}}"#
        ))
        .expect("refreshable expired session");
        let AuthState::Active(auth) = state else {
            panic!("expected refreshable session");
        };
        assert_eq!(auth.access_token, "old");
        assert!(auth.refresh_token.is_some());
    }

    #[test]
    fn default_file_is_used_when_present() {
        if super::default_auth_path().is_some_and(|path| path.exists()) {
            assert!(matches!(load_auth(""), Ok(AuthState::Active(_))));
        }
    }

    #[test]
    fn configured_missing_file_does_not_consult_os_keyring() {
        let path = std::env::temp_dir().join(format!(
            "ai-usage-dashboard-missing-agy-{}.json",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&path);
        assert!(matches!(
            load_auth(path.to_str().expect("utf-8 temp path")),
            Err(AuthError::Missing)
        ));
    }

    #[test]
    fn missing_tokens_are_login_required() {
        assert!(matches!(
            parse_auth_text(r#"{"token":{}}"#),
            Err(super::AuthError::Missing)
        ));
    }

    #[test]
    fn expired_access_without_refresh_is_session_expired() {
        let expired = (Utc::now() - Duration::hours(1)).to_rfc3339();
        assert!(matches!(
            parse_auth_text(&format!(
                r#"{{"token":{{"access_token":"old","expiry":"{expired}"}}}}"#
            )),
            Ok(AuthState::Expired)
        ));
    }

    fn sample_oauth_client() -> (String, String) {
        (
            format!("123-abc.apps.{}", "googleusercontent.com"),
            format!("GOCSPX-{}", "abcdefghijklmnopqrstuvwxyz12"),
        )
    }

    #[test]
    fn oauth_client_is_parsed_from_credential_json() {
        let (client_id, client_secret) = sample_oauth_client();
        let AuthState::Active(auth) = parse_auth_text(&format!(
            r#"{{"token":{{"access_token":"a","refresh_token":"r","client_id":"{client_id}","client_secret":"{client_secret}"}}}}"#
        ))
        .expect("auth with oauth client") else {
            panic!("expected active session");
        };
        assert_eq!(auth.oauth_client_id.as_deref(), Some(client_id.as_str()));
        let clients = super::resolve_oauth_clients(&auth);
        assert!(clients.iter().any(|client| client.client_id == client_id));
    }

    #[test]
    fn oauth_client_is_parsed_from_installed_artifact_text() {
        let (client_id, client_secret) = sample_oauth_client();
        let hay = format!(
            r#"vs/platform/cloudCode/common/oauthClient.js "{client_id}" "{client_secret}""#
        );
        let client = super::parse_oauth_client_from_text(&hay).expect("artifact client");
        assert_eq!(client.client_id, client_id);
        assert!(client.client_secret.starts_with("GOCSPX-"));
    }

    #[test]
    fn oauth_scan_strips_binary_garbage_around_google_client() {
        let client_id = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
        let client_secret = format!("GOCSPX-{}", "abcdefghijklmnopqrstuvwxyz12");
        let mut hay = Vec::new();
        hay.extend_from_slice(b"xxit");
        hay.extend_from_slice(client_id.as_bytes());
        hay.extend_from_slice(b"YY");
        hay.extend_from_slice(client_secret.as_bytes());
        hay.extend_from_slice(b"EXTRAGARBAGE123");
        let clients = super::parse_oauth_clients_from_bytes(&hay);
        assert!(
            clients.iter().any(
                |client| client.client_id == client_id && client.client_secret == client_secret
            ),
            "expected stripped client, got {clients:?}"
        );
    }

    #[test]
    fn refreshed_access_is_reused_for_the_same_login_until_it_expires() {
        let now = Utc::now();
        let auth = |refresh: &str| super::AntigravityAuth {
            access_token: "expired".into(),
            refresh_token: Some(refresh.into()),
            expires_at: Some(now - Duration::hours(1)),
            oauth_client_id: None,
            oauth_client_secret: None,
        };
        let (client_id, client_secret) = sample_oauth_client();
        let pair = super::OAuthClient {
            client_id: client_id.clone(),
            client_secret,
        };
        let fresh = super::AntigravityAuth {
            access_token: "fresh".into(),
            expires_at: Some(now + Duration::minutes(50)),
            ..auth("login-a")
        };
        super::remember_refresh("login-a", &pair, &fresh);

        let reused = super::remembered_access(&auth("login-a"), now).expect("same login");
        assert_eq!(reused.access_token, "fresh");
        assert_eq!(reused.oauth_client_id.as_deref(), Some(client_id.as_str()));
        assert!(super::remembered_access(&auth("login-b"), now).is_none());
        assert!(super::remembered_access(&auth("login-a"), now + Duration::minutes(50)).is_none());
    }

    #[test]
    fn refresh_rejection_keeps_the_status_and_googles_error_code_only() {
        assert_eq!(
            super::refresh_rejection(
                401,
                r#"{"error":"invalid_client","error_description":"The provided client secret is invalid."}"#
            ),
            "HTTP 401 invalid_client"
        );
        assert_eq!(
            super::refresh_rejection(400, r#"{"error":"Bad token ya29.secret"}"#),
            "HTTP 400"
        );
        assert_eq!(super::refresh_rejection(503, "<html>"), "HTTP 503");
    }

    #[test]
    fn oauth_scan_trims_short_trailing_bytes_after_secret() {
        // agy 1.4+ lays the secret out with only ~5 identifier bytes after it,
        // which keeps the run inside the plausible-length window.
        let client_id = "1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com";
        let client_secret = format!("GOCSPX-{}", "abcdefghijklmnopqrstuvwxyz12");
        let mut hay = Vec::new();
        hay.extend_from_slice(client_id.as_bytes());
        hay.extend_from_slice(b"\0");
        hay.extend_from_slice(client_secret.as_bytes());
        hay.extend_from_slice(b"oauth");
        let clients = super::parse_oauth_clients_from_bytes(&hay);
        assert!(
            clients.iter().any(
                |client| client.client_id == client_id && client.client_secret == client_secret
            ),
            "expected trimmed client, got {clients:?}"
        );
    }
}
