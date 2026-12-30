//! In-memory recovery only. Never persist or send credential metadata.
use crate::cache::CacheState;
use crate::config::Config;
use crate::fetchers::{
    self, antigravity::SESSION_EXPIRED, MSG_AUTH_EXPIRED, MSG_AUTH_FORBIDDEN, MSG_CREDENTIAL_ERROR,
    MSG_FAILED, MSG_LOGIN_REQUIRED,
};
use crate::models::{CardTiming, EnabledProviders, Services, UsageSummary};
use chrono::{DateTime, Duration, Utc};
use std::{collections::HashMap, time::SystemTime};

const BACKOFF: [i64; 3] = [10, 30, 120];

// A missing entry is not watched. An entry with None waits for file creation.
pub type AuthTimes = HashMap<&'static str, Option<SystemTime>>;

pub fn auth_times(config: &Config, selected: EnabledProviders) -> AuthTimes {
    let mut stamps = AuthTimes::new();
    if selected.codex {
        stamps.insert("codex", fetchers::codex::auth_modified(config));
    }
    if selected.antigravity {
        stamps.insert("antigravity", fetchers::antigravity::auth_modified(config));
    }
    stamps
}

#[derive(Default)]
pub struct Recovery {
    attempts: HashMap<&'static str, usize>,
    due: HashMap<&'static str, DateTime<Utc>>,
    watch: AuthTimes,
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
        !self.watch.is_empty() || !self.due.is_empty()
    }

    pub fn retain_enabled(&mut self, enabled: EnabledProviders) {
        self.watch.retain(|key, _| scope(enabled, key).count() != 0);
        self.due.retain(|key, _| scope(enabled, key).count() != 0);
        self.attempts
            .retain(|key, _| scope(enabled, key).count() != 0);
    }

    pub fn watched(&self, enabled: EnabledProviders) -> EnabledProviders {
        EnabledProviders {
            codex: enabled.codex && self.watch.contains_key("codex"),
            antigravity: enabled.antigravity && self.watch.contains_key("antigravity"),
            claude: false,
            deepseek: false,
            grok: false,
            cursor: false,
            opencodego: false,
        }
    }

    pub fn ready(&self, now: DateTime<Utc>, modified: &AuthTimes) -> Option<&'static str> {
        for key in ["codex", "antigravity"] {
            if let (Some(old), Some(Some(current))) = (self.watch.get(key), modified.get(key)) {
                if old.as_ref() != Some(current) {
                    return Some(key);
                }
            }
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
        modified: &AuthTimes,
        now: DateTime<Utc>,
    ) {
        summary.diagnostics.clear();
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
                let retryable = status == MSG_FAILED
                    || (key == "antigravity" && status == MSG_CREDENTIAL_ERROR);
                let eligible = shown && cooldown.is_none();
                if eligible && retryable {
                    let count = self.attempts.entry(key).or_default();
                    if let Some(seconds) = BACKOFF.get(*count) {
                        self.due.insert(key, now + Duration::seconds(*seconds));
                        *count += 1;
                    }
                } else {
                    self.attempts.remove(key);
                }
                self.watch.remove(key);
                let auth_error = matches!(
                    status,
                    MSG_AUTH_EXPIRED
                        | MSG_AUTH_FORBIDDEN
                        | MSG_LOGIN_REQUIRED
                        | MSG_CREDENTIAL_ERROR
                ) || (key == "antigravity"
                    && matches!(status, SESSION_EXPIRED | MSG_FAILED | "ACCOUNT MISMATCH"));
                if eligible && auth_error {
                    if let Some(stamp) = modified.get(key) {
                        self.watch.insert(key, *stamp);
                    }
                }
            }
            if shown {
                summary.diagnostics.insert(
                    key.into(),
                    CardTiming {
                        last_success: cache.get(key).map(|c| c.updated_at.to_rfc3339()),
                        retry_at: self.due.get(key).map(|t| t.to_rfc3339()),
                        cooldown_until: cooldown.map(|t| t.to_rfc3339()),
                        watching_auth: self.watch.contains_key(key),
                    },
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn times(codex: Option<SystemTime>, agy: Option<SystemTime>) -> AuthTimes {
        AuthTimes::from([("codex", codex), ("antigravity", agy)])
    }

    #[test]
    fn transient_backoff_stops_and_success_resets_it() {
        let mut r = Recovery::default();
        let mut s = UsageSummary::empty();
        let only = scope(s.enabled_providers, "codex");
        let mut cache = CacheState::default();
        let now = Utc::now();
        s.services.codex.status = "API ERROR".into();
        for delay in BACKOFF {
            r.record(&mut s, only, &cache, &times(None, None), now);
            assert_eq!(
                r.ready(now + Duration::seconds(delay - 1), &times(None, None)),
                None
            );
            assert_eq!(
                r.ready(now + Duration::seconds(delay), &times(None, None)),
                Some("codex")
            );
        }
        r.record(&mut s, only, &cache, &times(None, None), now);
        assert!(!r.pending());
        s.services.codex.status = "NOMINAL".into();
        r.record(&mut s, only, &cache, &times(None, None), now);
        s.services.codex.status = "API ERROR".into();
        r.record(&mut s, only, &cache, &times(None, None), now);
        assert!(r.pending());
        cache.set_provider_cooldown("codex", now + Duration::hours(1));
        r.record(&mut s, only, &cache, &times(None, None), now);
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
        r.record(&mut s, e, &CacheState::default(), &times(None, None), now);
        assert_eq!(r.ready(now + Duration::hours(2), &times(None, None)), None);
        assert_eq!(
            r.ready(now, &times(Some(SystemTime::now()), None)),
            Some("codex")
        );
        s.enabled_providers.codex = false;
        r.record(&mut s, e, &CacheState::default(), &times(None, None), now);
        assert!(!r.pending());
    }

    #[test]
    fn antigravity_credential_and_api_errors_have_bounded_retries() {
        let mut r = Recovery::default();
        let mut s = UsageSummary::empty();
        s.enabled_providers.antigravity = true;
        let only = scope(s.enabled_providers, "antigravity");
        let cache = CacheState::default();
        let stamps = times(None, None);
        let now = Utc::now();
        for status in [MSG_CREDENTIAL_ERROR, MSG_FAILED] {
            s.services.antigravity.status = status.into();
            for delay in BACKOFF {
                r.record(&mut s, only, &cache, &stamps, now);
                let due = now + Duration::seconds(delay);
                assert_eq!(r.ready(due - Duration::seconds(1), &stamps), None);
                assert_eq!(r.ready(due, &stamps), Some("antigravity"));
            }
            r.record(&mut s, only, &cache, &stamps, now);
            assert_eq!(r.ready(now + Duration::days(1), &stamps), None);
            assert_eq!(
                r.ready(now, &times(None, Some(SystemTime::now()))),
                Some("antigravity")
            );
            s.services.antigravity.status = "NOMINAL".into();
            r.record(&mut s, only, &cache, &stamps, now);
            assert!(!r.pending());
        }
    }

    #[test]
    fn scoped_refresh_keeps_independent_auth_watches_and_clears_only_disabled_ones() {
        let mut r = Recovery::default();
        let mut s = UsageSummary::empty();
        s.enabled_providers.antigravity = true;
        let enabled = s.enabled_providers;
        let only = scope(enabled, "antigravity");
        let now = Utc::now();
        let cache = CacheState::default();
        let old = Some(SystemTime::UNIX_EPOCH);
        let new = Some(SystemTime::now());
        s.services.codex.status = MSG_AUTH_EXPIRED.into();
        s.services.antigravity.status = SESSION_EXPIRED.into();
        r.record(&mut s, enabled, &cache, &times(old, old), now);
        assert!(s.diagnostics["codex"].watching_auth && s.diagnostics["antigravity"].watching_auth);
        assert_eq!(r.ready(now, &times(old, None)), None);
        assert_eq!(r.ready(now, &times(old, new)), Some("antigravity"));
        s.services.antigravity.status = MSG_CREDENTIAL_ERROR.into();
        r.record(
            &mut s,
            only,
            &cache,
            &AuthTimes::from([("antigravity", new)]),
            now,
        );
        assert_eq!(r.ready(now, &times(old, new)), None);
        assert_eq!(r.ready(now, &times(new, new)), Some("codex"));
        r.retain_enabled(scope(enabled, "codex"));
        assert!(!r.watched(enabled).antigravity);
        assert_eq!(r.ready(now + Duration::minutes(5), &times(old, old)), None);
        assert_eq!(r.ready(now, &times(new, new)), Some("codex"));
    }

    #[test]
    fn account_mismatch_or_missing_login_waits_for_a_file_change() {
        let now = Utc::now();
        for status in ["ACCOUNT MISMATCH", MSG_LOGIN_REQUIRED, MSG_AUTH_FORBIDDEN] {
            let mut r = Recovery::default();
            let mut s = UsageSummary::empty();
            s.enabled_providers.antigravity = true;
            s.services.antigravity.status = status.into();
            let agy = scope(s.enabled_providers, "antigravity");
            r.record(&mut s, agy, &CacheState::default(), &times(None, None), now);
            let timing = &s.diagnostics["antigravity"];
            assert!(timing.watching_auth);
            assert!(timing.retry_at.is_none());
            assert_eq!(r.ready(now + Duration::days(1), &times(None, None)), None);
            assert_eq!(
                r.ready(now, &times(None, Some(SystemTime::now()))),
                Some("antigravity")
            );
        }
    }

    #[test]
    fn antigravity_cooldown_blocks_file_and_timer_retries() {
        let mut r = Recovery::default();
        let mut s = UsageSummary::empty();
        s.enabled_providers.antigravity = true;
        let only = scope(s.enabled_providers, "antigravity");
        let mut cache = CacheState::default();
        let now = Utc::now();
        s.services.antigravity.status = MSG_CREDENTIAL_ERROR.into();
        r.record(&mut s, only, &cache, &times(None, None), now);
        cache.set_provider_cooldown("antigravity", now + Duration::hours(1));
        r.record(&mut s, only, &cache, &times(None, None), now);
        assert!(!r.pending());
        assert!(!s.diagnostics["antigravity"].watching_auth);
        assert!(s.diagnostics["antigravity"].retry_at.is_none());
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
