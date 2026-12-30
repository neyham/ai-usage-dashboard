//! AITOP selected RSS. No WebView requests, external assets or account credentials.
use chrono::{DateTime, Utc};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

const FEEDS: [&str; 2] = [
    "https://aitop.news/feed.xml",
    "https://airebao.com/feed.xml",
];
const MAX_BYTES: usize = 1_000_000;

#[derive(Deserialize)]
struct Rss {
    channel: Channel,
}
#[derive(Deserialize)]
struct Channel {
    #[serde(default)]
    item: Vec<Item>,
}
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Item {
    guid: String,
    title: String,
    description: String,
    source: String,
    pub_date: String,
}
#[derive(Clone, Serialize)]
pub struct Story {
    id: String,
    title: String,
    body: String,
    source: String,
    at: DateTime<Utc>,
}

fn parse(xml: &str, chinese: bool) -> Option<Vec<Story>> {
    if xml.len() > MAX_BYTES || xml.contains("<!DOCTYPE") {
        return None;
    }
    let feed: Rss = quick_xml::de::from_str(xml).ok()?;
    // AITOP appends an HTML source link to plain-text paragraphs. Retain no active markup.
    let link = Regex::new(r"(?is)<a\b[^>]*>.*?</a>|</?[a-z][^>]*>").ok()?;
    let clean = |s: &str, max: usize| {
        let text = link.replace_all(s, " ");
        text.lines()
            .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n")
            .chars()
            .take(max)
            .collect::<String>()
    };
    let mut rows = Vec::new();
    for item in feed.channel.item.into_iter().take(100) {
        let Ok(date) = DateTime::parse_from_rfc2822(&item.pub_date) else {
            continue;
        };
        let title = clean(&item.title, 300);
        let body = clean(&item.description, 6000);
        let id = item.guid;
        if id.is_empty() || id.len() > 80 || title.is_empty() || body.is_empty() {
            continue;
        }
        if !chinese
            && (title.contains(['，', '。'])
                || title.contains(is_han)
                || body.chars().filter(|&c| is_han(c)).count() * 10 > body.chars().count())
        {
            continue;
        }
        rows.push(Story {
            id,
            title,
            body,
            source: clean(&item.source, 64),
            at: date.to_utc(),
        });
    }
    rows.sort_by_key(|row| std::cmp::Reverse(row.at));
    let (mut ids, mut titles) = (HashSet::new(), HashSet::new());
    rows.retain(|r| ids.insert(r.id.clone()) && titles.insert(r.title.to_lowercase()));
    Some(rows)
}
fn is_han(c: char) -> bool {
    ('\u{3400}'..='\u{9fff}').contains(&c)
}

async fn fetch(chinese: bool) -> Option<Vec<Story>> {
    let mut res = reqwest::Client::builder()
        .user_agent(concat!("AIUsageDashboard/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(8))
        .build()
        .ok()?
        .get(FEEDS[chinese as usize])
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    let mut data = Vec::new();
    while let Some(chunk) = res.chunk().await.ok()? {
        if data.len() + chunk.len() > MAX_BYTES {
            return None;
        }
        data.extend_from_slice(&chunk);
    }
    parse(std::str::from_utf8(&data).ok()?, chinese)
}

#[derive(Default)]
struct Cache {
    last: Option<Instant>,
    rows: Vec<Story>,
}
#[derive(Default)]
pub struct News([Mutex<Cache>; 2]);

#[tauri::command]
pub async fn get_news(
    state: tauri::State<'_, crate::AppState>,
    news: tauri::State<'_, News>,
    chinese: bool,
) -> Result<Vec<Story>, String> {
    if state.judge_demo || !state.config.lock().await.mock_mode.is_empty() {
        return Ok(vec![Story {
            id: "demo".into(),
            at: Utc::now(),
            source: "DEMO".into(),
            title: if chinese {
                "示例快讯 · 点这里阅读摘要"
            } else {
                "Sample headline · Select to read"
            }
            .into(),
            body: if chinese {
                "这是离线演示。实际运行时，这里显示 AI 热报提供的新闻摘要。"
            } else {
                "Offline demo. Live mode displays the summary supplied by AITOP."
            }
            .into(),
        }]);
    }
    let mut cache = news.0[chinese as usize].lock().await;
    if cache
        .last
        .is_none_or(|t| t.elapsed() >= Duration::from_secs(29 * 60))
    {
        cache.last = Some(Instant::now());
        if let Some(rows) = fetch(chinese).await.filter(|rows| !rows.is_empty()) {
            cache.rows = rows
        }
    }
    let now = Utc::now();
    Ok(cache
        .rows
        .iter()
        .filter(|s| (0..72 * 3600).contains(&(now - s.at).num_seconds()))
        .cloned()
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plain_text_bilingual_rss() {
        let item = |id: &str, title: &str| {
            format!(
                r#"<item><guid>{id}</guid><title>{title}</title><pubDate>Wed, 30 Dec 2026 02:16:55 +0000</pubDate><description><![CDATA[One & two

Next<p><a href="https://invalid.example">Read source</a></p>]]></description></item>"#
            )
        };
        let xml = format!(
            "<rss><channel>{}{}{}<item/></channel></rss>",
            item("1", "A &amp; B"),
            item("2", "A &amp; B"),
            item("3", "中文")
        );
        let en = parse(&xml, false).unwrap();
        assert_eq!(en.len(), 1);
        assert_eq!(en[0].title, "A & B");
        assert_eq!(en[0].body, "One & two\n\nNext");
        assert_eq!(parse(&xml, true).unwrap().len(), 2);
        assert!(parse("<!DOCTYPE rss><rss/>", false).is_none());
        assert!(parse("offline", false).is_none());
    }
    #[test]
    fn optional_public_rss_check() {
        if std::env::var_os("TEST_PUBLIC_AITOP").is_none() {
            return;
        }
        tauri::async_runtime::block_on(async {
            for zh in [true, false] {
                let rows = fetch(zh).await.expect("AITOP RSS");
                assert!(!rows.is_empty());
                assert!(rows.iter().all(|r| !r.body.contains("<a href=")));
                println!(
                    "{} · {} readable items, newest {}",
                    FEEDS[zh as usize],
                    rows.len(),
                    rows[0].at
                );
            }
        })
    }
}
