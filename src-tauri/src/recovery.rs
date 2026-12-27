//! In-memory recovery only. Never persist or send credential metadata.
use crate::cache::CacheState;
use crate::fetchers::{
    self, MSG_AUTH_EXPIRED, MSG_AUTH_FORBIDDEN, MSG_CREDENTIAL_ERROR, MSG_LOGIN_REQUIRED,
};
use crate::models::{CardTiming, EnabledProviders, Services, UsageSummary};
use chrono::{DateTime, Duration, Utc};
use std::{collections::HashMap, time::SystemTime};

const BACKOFF: [i64; 3] = [10, 30, 120];

#[derive(Default)]
pub struct Recovery {
    attempts: HashMap<&'static str, usize>,
    due: HashMap<&'static str, DateTime<Utc>>,
    pub watch: Option<Option<SystemTime>>,
}

// A single X subscription can change between unified and split at any refresh.
pub fn scope(e: EnabledProviders, key: &str) -> EnabledProviders {
    let x = matches!(key, "grok" | "cursor");
    EnabledProviders {
        codex: e.codex && key == "codex",
        claude: e.claude && key == "claude",
        deepseek: e.deepseek && key == "deepseek",
        antigravity: e.antigravity && key == "antigravity",
        opencodego: e.opencodego && key == "opencodego",
        grok: e.grok && x,
        cursor: e.cursor && x,
    }
}

pub fn merge(
    mut prior: Services,
    fresh: Services,
    selected: EnabledProviders,
    enabled: EnabledProviders,
) -> UsageSummary {
    let selected = EnabledProviders {
        grok: selected.x_pool(),
        ..selected
    };
    macro_rules! update {
        ($($key:ident),+) => {{
            $(if selected.$key { prior.$key = fresh.$key; })+
            EnabledProviders { $($key: prior.$key.from_cache),+ }
        }}
    }
    let cached = update!(
        claude,
        codex,
        deepseek,
        grok,
        cursor,
        antigravity,
        opencodego
    );
    fetchers::assemble(prior, cached, enabled)
}

impl Recovery {
    pub fn pending(&self) -> bool {
        self.watch.is_some() || !self.due.is_empty()
    }

    pub fn ready(&self, now: DateTime<Utc>, modified: Option<SystemTime>) -> Option<&'static str> {
        if self
            .watch
            .is_some_and(|old| modified.is_some() && modified != old)
        {
            return Some("codex");
        }
        self.due
            .iter()
            .filter(|(_, when)| **when <= now)
            .min_by_key(|(_, when)| **when)
            .map(|(key, _)| *key)
    }

    pub fn record(
        &mut self,
        summary: &mut UsageSummary,
        selected: EnabledProviders,
        cache: &CacheState,
        modified: Option<SystemTime>,
        now: DateTime<Utc>,
    ) {
        let e = fetchers::shown_providers(summary.enabled_providers, &summary.services);
        let s = &summary.services;
        for (key, shown, checked, status) in [
            ("codex", e.codex, selected.codex, s.codex.status.as_str()),
            (
                "claude",
                e.claude,
                selected.claude,
                s.claude.status.as_str(),
            ),
            (
                "deepseek",
                e.deepseek,
                selected.deepseek,
                s.deepseek.status.as_str(),
            ),
            (
                "antigravity",
                e.antigravity,
                selected.antigravity,
                s.antigravity.status.as_str(),
            ),
            (
                "opencodego",
                e.opencodego,
                selected.opencodego,
                s.opencodego.status.as_str(),
            ),
            ("grok", e.grok, selected.x_pool(), s.grok.status.as_str()),
            (
                "cursor",
                e.cursor,
                selected.cursor,
                s.cursor.status.as_str(),
            ),
        ] {
            let cooldown = if key == "claude" {
                cache.cooldown_active()
            } else {
                cache.provider_cooldown_active(key)
            };
            if checked || !shown {
                self.due.remove(key);
                if shown && status == "API ERROR" && cooldown.is_none() {
                    let count = self.attempts.entry(key).or_default();
                    if let Some(seconds) = BACKOFF.get(*count) {
                        self.due.insert(key, now + Duration::seconds(*seconds));
                        *count += 1;
                    }
                } else {
                    self.attempts.remove(key);
                }
                if key == "codex" {
                    self.watch = (shown
                        && matches!(
                            status,
                            MSG_AUTH_EXPIRED
                                | MSG_AUTH_FORBIDDEN
                                | MSG_LOGIN_REQUIRED
                                | MSG_CREDENTIAL_ERROR
                        ))
                    .then_some(modified);
                }
            }
            if shown {
                summary.diagnostics.insert(
                    key.into(),
                    CardTiming {
                        last_success: cache.get(key).map(|c| c.updated_at.to_rfc3339()),
                        retry_at: self.due.get(key).map(|t| t.to_rfc3339()),
                        cooldown_until: cooldown.map(|t| t.to_rfc3339()),
                        watching_auth: key == "codex" && self.watch.is_some(),
                    },
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_backoff_stops_and_success_resets_it() {
        let mut r = Recovery::default();
        let mut s = UsageSummary::empty();
        let only = scope(s.enabled_providers, "codex");
        let mut cache = CacheState::default();
        let now = Utc::now();
        s.services.codex.status = "API ERROR".into();
        for delay in BACKOFF {
            r.record(&mut s, only, &cache, None, now);
            assert_eq!(r.ready(now + Duration::seconds(delay - 1), None), None);
            assert_eq!(r.ready(now + Duration::seconds(delay), None), Some("codex"));
        }
        r.record(&mut s, only, &cache, None, now);
        assert!(!r.pending());
        s.services.codex.status = "NOMINAL".into();
        r.record(&mut s, only, &cache, None, now);
        s.services.codex.status = "API ERROR".into();
        r.record(&mut s, only, &cache, None, now);
        assert!(r.pending());
        cache.set_provider_cooldown("codex", now + Duration::hours(1));
        r.record(&mut s, only, &cache, None, now);
        assert!(!r.pending());
        assert!(s.diagnostics["codex"].cooldown_until.is_some());
    }

    #[test]
    fn credentials_require_a_change_and_watch_stops_when_disabled() {
        let mut r = Recovery::default();
        let mut s = UsageSummary::empty();
        s.services.codex.status = MSG_AUTH_EXPIRED.into();
        let now = Utc::now();
        let e = s.enabled_providers;
        r.record(&mut s, e, &CacheState::default(), None, now);
        assert_eq!(r.ready(now + Duration::hours(2), None), None);
        assert_eq!(r.ready(now, Some(SystemTime::now())), Some("codex"));
        s.enabled_providers.codex = false;
        r.record(&mut s, e, &CacheState::default(), None, now);
        assert!(!r.pending());
    }

    #[test]
    fn partial_refresh_preserves_other_errors_and_x_pool() {
        let e = EnabledProviders {
            grok: true,
            cursor: true,
            ..Default::default()
        };
        assert_eq!(scope(e, "grok").count(), 2);
        assert_eq!(scope(e, "invalid").count(), 0);
        let mut old = Services::default();
        old.claude.status = "AUTH EXPIRED".into();
        old.grok.unified = true;
        let mut fresh = Services::default();
        fresh.codex.status = "NOMINAL".into();
        let s = merge(old, fresh, scope(e, "codex"), e);
        assert!(s.services.grok.unified);
        assert_eq!(s.services.claude.status, "AUTH EXPIRED");
        assert_eq!(s.status, "partial");
    }
}
