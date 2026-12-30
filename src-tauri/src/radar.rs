//! Public reset announcements. Separate client and cache: no provider credentials,
//! account selectors, or usage requests participate in this command.
use chrono::{DateTime, Utc};
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

const URLS: [&str; 3] = [
    "https://codex-resets.com/api/resets",
    "https://reset-tracker.com/",
    "https://theresetwars.com/api/resets.json",
];
// Expire before the 20-minute UI poll, allowing for request time.
const TTL: Duration = Duration::from_secs(19 * 60);
const LIMIT: usize = 2_000_000;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    provider: String,
    kind: &'static str,
    at: DateTime<Utc>,
    source: &'static str,
    post: Option<String>,
    text: String,
    uncertain: bool,
    checked: DateTime<Utc>,
    announced: Option<DateTime<Utc>>,
}

fn stamp(s: &str) -> Option<DateTime<Utc>> {
    let full = if s.len() == 17 && s.ends_with('Z') {
        format!("{}:00Z", s.get(..16)?)
    } else {
        s.to_owned()
    };
    DateTime::parse_from_rfc3339(&full).ok().map(|x| x.to_utc())
}
fn post_url(s: &str) -> bool {
    let Some(path) = s.strip_prefix("https://x.com/") else {
        return false;
    };
    let Some((user, id)) = path.split_once("/status/") else {
        return false;
    };
    (1..=20).contains(&user.len())
        && user.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        && (1..=22).contains(&id.len())
        && id.bytes().all(|c| c.is_ascii_digit())
}
fn event(
    provider: &str,
    kind: &'static str,
    at: &str,
    source: usize,
    link: &str,
    text: &str,
) -> Option<Event> {
    Some(Event {
        provider: provider.to_owned(),
        kind,
        at: stamp(at)?,
        source: URLS[source],
        post: post_url(link).then(|| link.to_owned()),
        text: text
            .split_whitespace()
            .take(75)
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(420)
            .collect(),
        uncertain: false,
        checked: Utc::now(),
        announced: None,
    })
}
fn val<'a>(o: &'a Value, k: &str) -> &'a str {
    o[k].as_str().unwrap_or_default()
}
fn codex(body: &str) -> Option<Vec<Event>> {
    let d: Value = serde_json::from_str(body).ok()?;
    let at = val(&d["stats"], "last_reset_at");
    let row = d["events"]
        .as_array()?
        .iter()
        .find(|v| val(v, "announced_at") == at)
        .unwrap_or(&Value::Null);
    let mut rows = vec![event(
        "codex",
        "reset",
        at,
        0,
        val(row, "tweet_url"),
        val(row, "text"),
    )?];
    let s = d.get("scheduled")?;
    if !s.is_null() {
        let mut e = event(
            "codex",
            "scheduled",
            val(s, "scheduled_for"),
            0,
            val(s, "tweet_url"),
            val(s, "text"),
        )?;
        e.announced = stamp(val(s, "announced_at"));
        rows.push(e);
    }
    Some(rows)
}
fn backup(body: &str) -> Option<Vec<Event>> {
    let d: Value = serde_json::from_str(body).ok()?;
    let rows: Vec<_> = d["resets"]
        .as_array()?
        .iter()
        .filter_map(|r| {
            let provider = match val(r, "lab") {
                "google" => "antigravity",
                "anthropic" => "claude",
                "openai" => "codex",
                _ => return None,
            };
            let kind = match val(r, "type") {
                "global" => "reset",
                "banked" => "grant",
                _ => return None,
            };
            event(
                provider,
                kind,
                val(r, "atUtc"),
                2,
                val(r, "url"),
                val(r, "text"),
            )
        })
        .collect();
    (!rows.is_empty()).then_some(rows)
}
fn tracker(body: &str) -> Option<Vec<Event>> {
    let capture = |pattern: &str, s: &str| {
        Regex::new(pattern)
            .unwrap()
            .captures(s)
            .map(|m| m[1].to_string())
            .unwrap_or_default()
    };
    let link = |s: &str| capture(r#"href="(https://x.com/\w+/status/\d+)""#, s);
    let mut rows = vec![];
    let sections = Regex::new(r"<h2>(Codex|Antigravity|Grok|Claude)</h2>").unwrap();
    let dates = Regex::new(r#"<time[^>]*datetime="([^"]+)""#).unwrap();
    let headers: Vec<_> = sections.captures_iter(body).collect();
    for (n, h) in headers.iter().enumerate() {
        let name = h[1].to_lowercase();
        let end = headers
            .get(n + 1)
            .map_or(body.len(), |h| h.get(0).unwrap().start());
        let chunk = &body[h.get(0)?.end()..end];
        for part in chunk.split("<tr>").skip(1) {
            let Some((row, _)) = part.split_once("</tr>") else {
                continue;
            };
            let lower = row.to_ascii_lowercase();
            let kind = if lower.contains("banked reset") {
                "grant"
            } else if lower.contains("usage reset")
                && !["subset", "partial", "affected users"]
                    .iter()
                    .any(|k| lower.contains(k))
            {
                "reset"
            } else {
                continue;
            };
            if rows
                .iter()
                .any(|r: &Event| r.provider == name && r.kind == kind)
            {
                continue;
            }
            let Some(at) = dates.captures(row) else {
                continue;
            };
            if let Some(mut e) = event(&name, kind, &at[1], 1, &link(row), "") {
                e.uncertain = lower.contains("not stated");
                rows.push(e)
            }
        }
    }
    for part in body.split(r#"<aside class="upcoming-reset""#).skip(1) {
        let Some((block, _)) = part.split_once("</aside>") else {
            continue;
        };
        let name = capture(r"<h2>[^>]*>(Codex|Antigravity|Claude|Grok)<", block).to_lowercase();
        if name.is_empty() {
            continue;
        }
        let at = capture(
            r#"data-(?:estimated-window-end|upcoming-at|scheduled-at)="([^"]+)""#,
            block,
        );
        let text = capture(r"<blockquote[^>]*>([^<]+)", block)
            .replace("&amp;", "&")
            .replace("&#39;", "'");
        if let Some(mut e) = event(&name, "scheduled", &at, 1, &link(block), &text) {
            e.announced = dates.captures(block).and_then(|m| stamp(&m[1]));
            rows.push(e)
        }
    }
    (!rows.is_empty()).then_some(rows)
}

type Feeds = [Option<Vec<Event>>; 3];
#[derive(Default)]
struct Cache {
    fetched: Option<Instant>,
    feeds: Feeds,
}
#[derive(Default)]
pub struct Radar(Mutex<Cache>);

fn combine(feeds: &Feeds, now: DateTime<Utc>) -> Vec<Event> {
    let mut latest = BTreeMap::new();
    let primary = feeds[0].as_ref().and_then(|rows| rows.first());
    for e in feeds.iter().flatten().flatten() {
        if (e.kind == "scheduled") != (e.at > now) {
            continue;
        }
        if e.provider == "codex"
            && e.kind == "scheduled"
            && e.source == URLS[1]
            && primary.is_some_and(|p| p.checked >= e.checked)
        {
            continue;
        }
        let saved = latest
            .entry((e.provider.clone(), e.kind))
            .or_insert_with(|| e.clone());
        if (e.kind == "scheduled" && e.checked > saved.checked)
            || (e.kind != "scheduled" && e.at > saved.at)
        {
            *saved = e.clone();
        } else if saved.text.is_empty() && e.post.is_some() && e.post == saved.post {
            saved.text.clone_from(&e.text)
        }
    }
    latest
        .iter()
        .filter(|((name, k), e)| {
            *k != "scheduled"
                || latest
                    .get(&(name.clone(), "reset"))
                    .is_none_or(|last| e.announced.is_none_or(|a| a > last.at))
        })
        .map(|(_, e)| e.clone())
        .collect()
}
async fn request(client: reqwest::Client, index: usize) -> Option<Vec<Event>> {
    let mut response = client
        .get(URLS[index])
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if data.len() + chunk.len() > LIMIT {
            return None;
        }
        data.extend_from_slice(&chunk);
    }
    let text = std::str::from_utf8(&data).ok()?;
    [codex, tracker, backup][index](text)
}
impl Radar {
    async fn read(&self) -> Vec<Event> {
        let mut cache = self.0.lock().await;
        if cache.fetched.is_none_or(|t| t.elapsed() >= TTL) {
            let checked = Utc::now();
            if let Ok(client) = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(3))
                .timeout(Duration::from_secs(7))
                .build()
            {
                let tasks = [0, 1, 2].map(|i| tokio::spawn(request(client.clone(), i)));
                for (slot, task) in cache.feeds.iter_mut().zip(tasks) {
                    if let Ok(Some(mut rows)) = task.await {
                        for e in &mut rows {
                            e.checked = checked
                        }
                        *slot = Some(rows)
                    }
                }
            }
            cache.fetched = Some(Instant::now())
        }
        combine(&cache.feeds, Utc::now())
    }
}
#[tauri::command]
pub async fn get_reset_radar(
    state: tauri::State<'_, crate::AppState>,
    radar: tauri::State<'_, Radar>,
) -> Result<Vec<Event>, String> {
    if state.judge_demo || !state.config.lock().await.mock_mode.is_empty() {
        let now = Utc::now();
        return Ok([
            ("codex", "scheduled", 4),
            ("codex", "reset", -24),
            ("antigravity", "reset", -27),
        ]
        .into_iter()
        .filter_map(|(p, k, h)| {
            event(
                p,
                k,
                &(now + chrono::Duration::hours(h)).to_rfc3339(),
                if p == "codex" { 0 } else { 1 },
                "",
                "Demo announcement",
            )
        })
        .collect());
    }
    Ok(radar.read().await)
}

#[tauri::command]
pub fn open_reset_source(url: String) -> Result<(), String> {
    if !post_url(&url) && !URLS.contains(&url.as_str()) {
        return Err("Invalid source".into());
    }
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(target_os = "windows")]
    let cmd = "explorer.exe";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let cmd = "xdg-open";
    std::process::Command::new(cmd)
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|_| "Cannot open source".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn merge_and_expiry() {
        let c=codex(r#"{"scheduled":{"scheduled_for":"2026-12-30T08:00:00Z"},"stats":{"last_reset_at":"2026-12-29T00:00:00Z"},"events":[]}"#).unwrap();
        let t=tracker(r#"<h2>Antigravity</h2><tr><time datetime="2026-12-28T21:11:06.622000+00:00">Usage reset</time></tr>"#).unwrap();
        let b=backup(r#"{"resets":[{"type":"banked","lab":"anthropic","atUtc":"2026-12-21T19:45Z"},{"type":"subset","lab":"openai"}]}"#).unwrap();

        let feeds = [Some(c), Some(t), Some(b)];
        assert_eq!(
            combine(&feeds, stamp("2026-12-30T07:59:59Z").unwrap()).len(),
            4
        );
        assert_eq!(
            combine(&feeds, stamp("2026-12-30T08:00:00Z").unwrap()).len(),
            3
        );
        assert!(!post_url("https://x.com/../status/123"));
        assert!(post_url("https://x.com/_example/status/123"));
        assert!(tracker("unavailable").is_none());
    }
    #[test]
    fn tracker_forecast_is_a_fallback_and_cannot_resurrect_a_reset() {
        let html = r#"<aside class="upcoming-reset"><h2><span>Codex</span></h2>
          <span data-estimated-window-end="2026-12-30T08:00:00+00:00"></span>
          <time datetime="2026-12-29T00:58:05+00:00"></time>
          <blockquote>Tomorrow</blockquote><a href="https://x.com/sample/status/123"></a></aside>"#;
        let now = stamp("2026-12-30T02:00:00Z").unwrap();
        let mut feeds = [None, tracker(html), None];
        assert_eq!(combine(&feeds, now)[0].kind, "scheduled");
        feeds[0] = codex(
            r#"{"stats":{"last_reset_at":"2026-12-29T00:00:00Z"},"events":[],"scheduled":null}"#,
        );
        assert!(combine(&feeds, now).iter().all(|e| e.kind != "scheduled"));
        feeds[0] = None;
        feeds[2] =
            backup(r#"{"resets":[{"lab":"openai","type":"global","atUtc":"2026-12-30T01:37Z"}]}"#);
        assert!(combine(&feeds, now).iter().all(|e| e.kind != "scheduled"));
    }

    #[test]
    fn live_if_requested() {
        if std::env::var_os("TEST_PUBLIC_RESET_FEEDS").is_none() {
            return;
        }
        tauri::async_runtime::block_on(async {
            let r = Radar::default();
            let result = r.read().await;
            for v in &result {
                println!("{} {} {}", v.provider, v.kind, v.at)
            }
            let last = r.0.lock().await.fetched;
            assert!(r.0.lock().await.feeds.iter().all(Option::is_some));
            assert!(result.iter().any(|e| e.provider == "antigravity"));
            assert_eq!(r.read().await.len(), result.len());
            assert_eq!(last, r.0.lock().await.fetched);
        })
    }
}
