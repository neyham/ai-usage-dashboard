//! Codex usage fetcher. Reads the bearer token from `~/.codex/auth.json` and
//! queries the ChatGPT/Codex web backend. That endpoint is not a stable public
//! API, so malformed responses fall back to last-known-good cached data.
//!
//! Credential discovery uses the native home path, or an explicit
//! `codexAuthPath` file override. Explicit paths are fail closed. A top-level
//! `chatgpt_base_url` in the `config.toml` beside that file moves the backend,
//! as it does for the Codex CLI.

use super::{
    require_success, send, send_with_one_retry, FetchError, Resp, MSG_CREDENTIAL_ERROR,
    MSG_LOGIN_REQUIRED,
};
use crate::config::Config;
use crate::models::CodexService;
use crate::util::{clamp_percent, fmt_local, local_label, parse_datetime};
use anyhow::{anyhow, bail, Context};
use chrono::Utc;
use reqwest::Client;
use serde_json::Map;
use serde_json::Value;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

const DEFAULT_BASE_URL: &str = "https://chatgpt.com/backend-api";
const BACKEND_USAGE_PATH: &str = "/wham/usage";
const CODEX_API_USAGE_PATH: &str = "/api/codex/usage";
const RESET_CREDITS_PATH: &str = "/wham/rate-limit-reset-credits";
const RESET_CREDITS_TIMEOUT: Duration = Duration::from_secs(4);
const LONG_WINDOW_THRESHOLD_SECONDS: u64 = 24 * 60 * 60;
const MAX_AUTH_BYTES: usize = 64 * 1024;
type Window<'a> = &'a Map<String, Value>;
type WindowPair<'a> = (Option<Window<'a>>, Option<Window<'a>>);

struct CodexAuth {
    token: String,
    account_id: Option<String>,
}

#[derive(Debug)]
enum CodexAuthError {
    Missing,
    Invalid,
}

#[derive(Debug)]
struct MissingCodexToken;

impl std::fmt::Display for MissingCodexToken {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Codex token missing in auth.json")
    }
}

impl std::error::Error for MissingCodexToken {}

struct ResetCreditSummary {
    available: u64,
    earliest_expiry_local: Option<String>,
}

pub async fn fetch(config: &Config, client: &Client) -> Result<CodexService, FetchError> {
    let endpoints = Endpoints::from_base(configured_base_url(config).as_deref());
    let auth = match read_auth(config) {
        Ok(auth) => auth,
        Err(CodexAuthError::Missing) => {
            return Err(FetchError::Auth {
                message: MSG_LOGIN_REQUIRED,
            })
        }
        Err(CodexAuthError::Invalid) => {
            return Err(FetchError::Auth {
                message: MSG_CREDENTIAL_ERROR,
            })
        }
    };

    let resp: Resp = send_with_one_retry(|| authenticated_get(client, &endpoints.usage, &auth))
        .await
        .map_err(FetchError::Other)?;

    require_success(&resp, "Codex usage")?;
    let mut service = parse_usage(&resp.body).map_err(FetchError::Other)?;

    let request = authenticated_get(client, &endpoints.reset_credits, &auth)
        .timeout(RESET_CREDITS_TIMEOUT)
        .header("Accept", "application/json")
        .header("OpenAI-Beta", "codex-1")
        .header("originator", "ai-usage-dashboard");
    let reset_summary = match send(request).await {
        Ok(resp) if resp.is_success() => parse_reset_credits(&resp.body).ok(),
        _ => None,
    };
    if let Some(summary) = reset_summary {
        service.reset_credits_available = Some(summary.available);
        service.reset_credits_expire_local = summary.earliest_expiry_local;
    }

    Ok(service)
}

pub(crate) fn parse_usage(body: &str) -> anyhow::Result<CodexService> {
    let root: Value = serde_json::from_str(body).context("parse Codex usage body")?;
    let rate = root
        .get("rate_limit")
        .and_then(Value::as_object)
        .context("Codex usage missing rate_limit")?;
    let primary = rate
        .get("primary_window")
        .and_then(Value::as_object)
        .context("Codex usage missing primary_window")?;
    let secondary = rate.get("secondary_window").and_then(Value::as_object);
    let (five_hour, seven_day) = classify_windows(primary, secondary);

    Ok(CodexService {
        status: "NOMINAL".into(),
        from_cache: false,
        data_may_be_stale: false,
        plan: root
            .get("plan_type")
            .and_then(Value::as_str)
            .map(str::to_string),
        five_hour_percent: window_percent(five_hour, "five-hour")?,
        seven_day_percent: window_percent(seven_day, "seven-day")?,
        five_hour_reset_local: window_reset(five_hour),
        seven_day_reset_local: window_reset(seven_day),
        reset_credits_available: reset_credit_count(&root),
        reset_credits_expire_local: None,
    })
}

fn reset_credit_count(root: &Value) -> Option<u64> {
    root.get("rate_limit_reset_credits")?
        .get("available_count")?
        .as_u64()
}

fn parse_reset_credits(body: &str) -> anyhow::Result<ResetCreditSummary> {
    let root: Value = serde_json::from_str(body).context("parse Codex reset credits body")?;
    let available = root
        .get("available_count")
        .and_then(Value::as_u64)
        .context("Codex reset credits missing available_count")?;
    let now = Utc::now();
    let earliest_expiry_local = root
        .get("credits")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|credit| credit.get("status").and_then(Value::as_str) == Some("available"))
        .filter_map(|credit| credit.get("expires_at").and_then(parse_datetime))
        .filter(|expiry| *expiry > now)
        .min()
        .map(fmt_local);

    Ok(ResetCreditSummary {
        available,
        earliest_expiry_local,
    })
}

fn classify_windows<'a>(primary: Window<'a>, secondary: Option<Window<'a>>) -> WindowPair<'a> {
    let primary_is_long = is_long_window(primary);
    match secondary {
        Some(secondary) if primary_is_long && !is_long_window(secondary) => {
            (Some(secondary), Some(primary))
        }
        Some(secondary) => (Some(primary), Some(secondary)),
        None if primary_is_long => (None, Some(primary)),
        None => (Some(primary), None),
    }
}

fn is_long_window(window: &Map<String, Value>) -> bool {
    window
        .get("limit_window_seconds")
        .and_then(Value::as_u64)
        .is_some_and(|seconds| seconds >= LONG_WINDOW_THRESHOLD_SECONDS)
}

fn window_percent(window: Option<&Map<String, Value>>, label: &str) -> anyhow::Result<Option<f64>> {
    window
        .map(|window| {
            window
                .get("used_percent")
                .and_then(Value::as_f64)
                .map(clamp_percent)
                .with_context(|| format!("Codex usage missing {label} used_percent"))
        })
        .transpose()
}

fn window_reset(window: Option<&Map<String, Value>>) -> Option<String> {
    window?.get("reset_at").and_then(local_label)
}

fn authenticated_get(client: &Client, url: &str, auth: &CodexAuth) -> reqwest::RequestBuilder {
    let request = client
        .get(url)
        .header("Accept", "application/json")
        .header("Authorization", format!("Bearer {}", auth.token));
    match &auth.account_id {
        Some(account_id) => request.header("ChatGPT-Account-Id", account_id),
        None => request,
    }
}

fn read_auth(config: &Config) -> Result<CodexAuth, CodexAuthError> {
    let text = read_auth_text(config.codex_auth_path.trim()).map_err(|error| {
        let missing = error.chain().any(|cause| {
            cause
                .downcast_ref::<std::io::Error>()
                .is_some_and(|io_error| io_error.kind() == std::io::ErrorKind::NotFound)
        });
        if missing {
            CodexAuthError::Missing
        } else {
            CodexAuthError::Invalid
        }
    })?;
    parse_auth(&text).map_err(|error| {
        if error.downcast_ref::<MissingCodexToken>().is_some() {
            CodexAuthError::Missing
        } else {
            CodexAuthError::Invalid
        }
    })
}

fn read_auth_text(configured: &str) -> anyhow::Result<String> {
    read_file_limited(&auth_path(configured)?)
}

pub(crate) fn auth_modified(config: &Config) -> Option<std::time::SystemTime> {
    auth_path(config.codex_auth_path.trim())
        .ok()?
        .metadata()
        .ok()?
        .modified()
        .ok()
}

fn auth_path(configured: &str) -> anyhow::Result<PathBuf> {
    if configured.is_empty() {
        default_auth_path()
    } else {
        Ok(PathBuf::from(configured))
    }
}

struct Endpoints {
    usage: String,
    reset_credits: String,
}

impl Endpoints {
    /// Mirrors the Codex CLI: ChatGPT hosts live under `/backend-api`, and any
    /// other base serves the Codex API path.
    fn from_base(base: Option<&str>) -> Self {
        let mut base = base
            .map(str::trim)
            .filter(|value| value.starts_with("https://"))
            .unwrap_or(DEFAULT_BASE_URL)
            .trim_end_matches('/')
            .to_string();
        let chatgpt_host = ["https://chatgpt.com", "https://chat.openai.com"]
            .iter()
            .any(|host| base == *host || base.starts_with(&format!("{host}/")));
        if chatgpt_host && !base.contains("/backend-api") {
            base.push_str("/backend-api");
        }
        let usage_path = if base.contains("/backend-api") {
            BACKEND_USAGE_PATH
        } else {
            CODEX_API_USAGE_PATH
        };
        Self {
            usage: format!("{base}{usage_path}"),
            reset_credits: format!("{base}{RESET_CREDITS_PATH}"),
        }
    }
}

fn configured_base_url(config: &Config) -> Option<String> {
    let auth = auth_path(config.codex_auth_path.trim()).ok()?;
    let text = read_file_limited(&auth.parent()?.join("config.toml")).ok()?;
    parse_base_url(&text)
}

/// Top-level `chatgpt_base_url` only: keys after a `[table]` header belong to
/// that table. Comments and simple quoting are handled; nothing else is.
fn parse_base_url(contents: &str) -> Option<String> {
    for raw in contents.lines() {
        let line = raw.split('#').next().unwrap_or_default().trim();
        if line.starts_with('[') {
            return None;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key.trim() != "chatgpt_base_url" {
            continue;
        }
        let value = value.trim();
        let unquoted = value
            .strip_prefix('"')
            .and_then(|rest| rest.strip_suffix('"'))
            .or_else(|| {
                value
                    .strip_prefix('\'')
                    .and_then(|rest| rest.strip_suffix('\''))
            })
            .unwrap_or(value)
            .trim();
        return (!unquoted.is_empty()).then(|| unquoted.to_string());
    }
    None
}

fn default_auth_path() -> anyhow::Result<PathBuf> {
    Ok(dirs::home_dir()
        .ok_or_else(|| anyhow!("no home dir"))?
        .join(".codex")
        .join("auth.json"))
}

fn read_file_limited(path: &Path) -> anyhow::Result<String> {
    let file =
        std::fs::File::open(path).with_context(|| format!("read Codex file {}", path.display()))?;
    read_bounded_utf8(file)
}

fn read_bounded_utf8(reader: impl Read) -> anyhow::Result<String> {
    let mut bytes = Vec::new();
    reader
        .take((MAX_AUTH_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .context("read Codex credential data")?;
    if bytes.len() > MAX_AUTH_BYTES {
        bail!("Codex file exceeds {MAX_AUTH_BYTES} bytes");
    }
    String::from_utf8(bytes).context("Codex file is not UTF-8")
}

fn parse_auth(text: &str) -> anyhow::Result<CodexAuth> {
    let root: Value = serde_json::from_str(text).context("parse Codex auth.json")?;
    let tokens = &root["tokens"];
    let account_id = tokens
        .get("account_id")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    for key in ["access_token", "id_token"] {
        if let Some(t) = tokens.get(key).and_then(Value::as_str) {
            if !t.is_empty() {
                return Ok(CodexAuth {
                    token: t.to_string(),
                    account_id,
                });
            }
        }
    }
    Err(MissingCodexToken.into())
}

#[cfg(test)]
mod tests {
    use super::{
        default_auth_path, parse_auth, parse_base_url, parse_reset_credits, parse_usage, read_auth,
        read_auth_text, CodexAuthError, Endpoints,
    };
    use crate::config::Config;
    use crate::util::local_label;
    use serde_json::json;
    use std::io::Write;

    #[test]
    fn codex_usage_request_asks_for_json_with_account_scope() {
        let client = super::super::build_client(2).unwrap();
        let auth = super::CodexAuth {
            token: "synthetic-token".into(),
            account_id: Some("synthetic-account".into()),
        };
        let request =
            super::authenticated_get(&client, &super::Endpoints::from_base(None).usage, &auth)
                .build()
                .unwrap();
        let headers = request.headers();

        assert_eq!(headers["accept"], "application/json");
        assert_eq!(headers["authorization"], "Bearer synthetic-token");
        assert_eq!(headers["chatgpt-account-id"], "synthetic-account");
    }

    #[test]
    fn codex_used_percent_is_already_percent_scale() {
        let body = r#"{
            "plan_type": "pro",
            "rate_limit": {
                "primary_window": {
                    "used_percent": 1,
                    "reset_at": 1780813800
                },
                "secondary_window": {
                    "used_percent": 38,
                    "reset_at": 1781121600
                }
            },
            "rate_limit_reset_credits": { "available_count": 4 }
        }"#;

        let usage = parse_usage(body).expect("valid Codex usage");

        assert_eq!(usage.five_hour_percent, Some(1.0));
        assert_eq!(usage.seven_day_percent, Some(38.0));
        assert_eq!(usage.reset_credits_available, Some(4));
    }

    #[test]
    fn codex_usage_accepts_a_single_classified_window() {
        let body = r#"{
            "plan_type": "pro",
            "rate_limit": {
                "primary_window": {
                    "used_percent": 12,
                    "limit_window_seconds": 604800,
                    "reset_at": 1784502445
                },
                "secondary_window": null
            }
        }"#;

        let usage = parse_usage(body).expect("valid weekly-only Codex usage");

        assert_eq!(usage.five_hour_percent, None);
        assert_eq!(usage.seven_day_percent, Some(12.0));
        assert_eq!(usage.five_hour_reset_local, None);
        assert!(usage.seven_day_reset_local.is_some());
    }

    #[test]
    fn codex_usage_rejects_missing_windows_and_percentages() {
        for body in [
            r#"{}"#,
            r#"{"rate_limit":{"primary_window":{"used_percent":1},"secondary_window":{}}}"#,
            r#"{"rate_limit":{"primary_window":{"limit_window_seconds":604800}}}"#,
        ] {
            assert!(parse_usage(body).is_err(), "unexpectedly accepted {body}");
        }
    }

    #[test]
    fn codex_reset_credits_keep_count_and_earliest_available_expiry() {
        let body = r#"{
            "available_count": 3,
            "credits": [
                {"status":"available","expires_at":"2099-08-03T09:00:00Z"},
                {"status":"redeemed","expires_at":"2099-07-01T09:00:00Z"},
                {"status":"available","expires_at":null},
                {"status":"available","expires_at":"2099-08-01T09:00:00Z"}
            ]
        }"#;

        let summary = parse_reset_credits(body).expect("valid reset-credit inventory");

        assert_eq!(summary.available, 3);
        assert_eq!(
            summary.earliest_expiry_local,
            local_label(&json!("2099-08-01T09:00:00Z"))
        );
    }

    #[test]
    fn codex_auth_keeps_account_scope_without_exposing_it_to_the_service() {
        let auth = parse_auth(r#"{"tokens":{"access_token":"secret","account_id":"account-123"}}"#)
            .expect("valid auth");

        assert_eq!(auth.token, "secret");
        assert_eq!(auth.account_id.as_deref(), Some("account-123"));
    }

    #[test]
    fn codex_explicit_native_path_is_fail_closed() {
        let missing = std::env::temp_dir().join(format!(
            "ai-usage-dashboard-missing-codex-auth-{}.json",
            std::process::id()
        ));
        let err = read_auth_text(&missing.to_string_lossy()).expect_err("missing explicit path");
        let message = format!("{err:#}");
        assert!(
            message.contains("read Codex file"),
            "unexpected error: {message}"
        );
    }

    #[test]
    fn codex_auth_classifies_only_missing_credentials_as_login_required() {
        let root = std::env::temp_dir().join(format!(
            "ai-usage-dashboard-codex-auth-classification-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&root).expect("create auth fixture directory");

        let missing_config = Config {
            codex_auth_path: root.join("missing.json").to_string_lossy().into_owned(),
            ..Config::default()
        };
        assert!(matches!(
            read_auth(&missing_config),
            Err(CodexAuthError::Missing)
        ));

        let malformed = root.join("malformed.json");
        std::fs::write(&malformed, b"not-json").expect("write malformed auth fixture");
        let malformed_config = Config {
            codex_auth_path: malformed.to_string_lossy().into_owned(),
            ..Config::default()
        };
        assert!(matches!(
            read_auth(&malformed_config),
            Err(CodexAuthError::Invalid)
        ));

        let tokenless = root.join("tokenless.json");
        std::fs::write(&tokenless, br#"{"tokens":{}}"#).expect("write tokenless fixture");
        let tokenless_config = Config {
            codex_auth_path: tokenless.to_string_lossy().into_owned(),
            ..Config::default()
        };
        assert!(matches!(
            read_auth(&tokenless_config),
            Err(CodexAuthError::Missing)
        ));

        std::fs::remove_dir_all(root).expect("remove auth fixtures");
    }

    #[test]
    fn codex_explicit_native_path_reads_auth_json() {
        let path = std::env::temp_dir().join(format!(
            "ai-usage-dashboard-codex-auth-{}.json",
            std::process::id()
        ));
        let mut file = std::fs::File::create(&path).expect("create auth fixture");
        file.write_all(br#"{"tokens":{"access_token":"from-file","account_id":"acct"}}"#)
            .expect("write auth fixture");
        drop(file);

        let text = read_auth_text(&path.to_string_lossy()).expect("read explicit path");
        let auth = parse_auth(&text).expect("parse");
        assert_eq!(auth.token, "from-file");
        assert_eq!(auth.account_id.as_deref(), Some("acct"));

        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn codex_default_auth_path_is_home_dot_codex() {
        let path = default_auth_path().expect("home");
        assert!(path.ends_with(std::path::Path::new(".codex").join("auth.json")));
    }

    #[test]
    fn codex_base_url_comes_from_top_level_config_only() {
        assert_eq!(parse_base_url(""), None);
        assert_eq!(
            parse_base_url("model = \"o4\"\nchatgpt_base_url = \"https://proxy.example/backend-api/\" # proxy\n"),
            Some("https://proxy.example/backend-api/".into())
        );
        assert_eq!(
            parse_base_url("# chatgpt_base_url = \"https://old.example\"\nchatgpt_base_url='https://new.example'"),
            Some("https://new.example".into())
        );
        assert_eq!(
            parse_base_url("[profiles.work]\nchatgpt_base_url = \"https://scoped.example\""),
            None
        );
    }

    #[test]
    fn codex_endpoints_follow_the_cli_path_rules() {
        let default = Endpoints::from_base(None);
        assert_eq!(default.usage, "https://chatgpt.com/backend-api/wham/usage");
        assert_eq!(
            default.reset_credits,
            "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits"
        );
        assert_eq!(
            Endpoints::from_base(Some("https://chatgpt.com/")).usage,
            "https://chatgpt.com/backend-api/wham/usage"
        );
        assert_eq!(
            Endpoints::from_base(Some("https://proxy.example/backend-api/")).usage,
            "https://proxy.example/backend-api/wham/usage"
        );
        assert_eq!(
            Endpoints::from_base(Some("https://codex.example")).usage,
            "https://codex.example/api/codex/usage"
        );
        // The bearer token never goes to a plaintext or malformed base.
        for base in ["http://proxy.example", "proxy.example", ""] {
            assert_eq!(
                Endpoints::from_base(Some(base)).usage,
                default.usage,
                "{base}"
            );
        }
    }
}
