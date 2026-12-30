import type { Services, UsageSummary } from "./types";
import { formatPrepaidUsd } from "./timePace";

export const ids = ["codex", "deepseek", "grok", "antigravity", "claude", "opencodego", "cursor"] as const;
export type Provider = (typeof ids)[number];
export type Labels = (zh: string, en: string) => string;
export const names = {
  codex: "Codex",
  deepseek: "DeepSeek",
  grok: "Grok",
  antigravity: "Antigravity",
  claude: "Claude",
  opencodego: "OpenCode Go",
  cursor: "Cursor",
};
const colors: Record<Provider, string> = {
  codex: "#f58ab8",
  deepseek: "#438fff",
  grok: "#ffb632",
  antigravity: "#a076fa",
  claude: "#ff7545",
  opencodego: "#41dfba",
  cursor: "#70cadd",
};
const posters = import.meta.glob("./assets/posters/*.webp", { eager: true, import: "default" }) as Record<
  string,
  string
>;
const sprites = import.meta.glob("./assets/mascots-ip/*.webp", { eager: true, import: "default" }) as Record<
  string,
  string
>;
// Hosts are illustrations, independent of which services have credentials.
const cast = ids.filter((id) => id !== "cursor");
export function pickHost(current?: Provider, last?: Provider) {
  const pool = cast.filter((id) => id !== current && id !== last);
  const id = pool[Math.floor(Math.random() * pool.length)];
  return { id, name: names[id], color: colors[id], image: posters["./assets/posters/" + id + ".webp"] };
}
export const missing = { status: "AWAITING DATA", fromCache: false, dataMayBeStale: false };
export const pct = (v?: number) => (v == null ? "—" : Math.round(v) + "%");
export const clamp = (n: number) => Math.max(0, Math.min(100, n));
export type Metric = { label: string; percent?: number; reset?: string; value?: string };

export function visible(summary: UsageSummary) {
  const enabled = summary.enabledProviders;
  // An X seat replaces legacy Cursor. Keep independently authenticated seats separate.
  if (summary.services.grok.unified && (enabled.cursor || enabled.grok)) {
    return ids.filter((p) => p === "grok" || (enabled[p] && p !== "cursor"));
  }
  return ids.filter((p) => enabled[p]);
}
export function localDay(d: Date) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
    "-",
  );
}
function metrics(p: Provider, services: Services, t: Labels, today: string) {
  const list: Metric[] = [];
  function add(label: string, percent?: number, reset?: string, value?: string) {
    if (percent != null || reset || value) list.push({ label, percent, reset, value });
  }
  if (p === "claude" || p === "codex" || p === "antigravity") {
    const s = services[p];
    const prefix = p === "antigravity" ? "Gemini " : "";
    add(prefix + "7D", s.sevenDayPercent, s.sevenDayResetLocal);
    add(prefix + "5H", s.fiveHourPercent, s.fiveHourResetLocal);
    if (p === "claude") add(t("额外用量", "Extra"), services.claude.extraUsagePercent);
    if (p === "antigravity") {
      const a = services.antigravity;
      add("Claude·GPT 7D", a.claudeSevenDayPercent, a.claudeSevenDayResetLocal);
      add("Claude·GPT 5H", a.claudeFiveHourPercent, a.claudeFiveHourResetLocal);
      for (const g of a.extraGroups ?? []) {
        add(g.label + " 7D", g.sevenDayPercent, g.sevenDayResetLocal);
        add(g.label + " 5H", g.fiveHourPercent, g.fiveHourResetLocal);
      }
    }
  } else if (p === "opencodego") {
    const s = services.opencodego;
    add("7D", s?.weeklyPercent, s?.weeklyResetLocal);
    add("5H", s?.rollingPercent, s?.rollingResetLocal);
    add("Month", s?.monthlyPercent, s?.monthlyResetLocal);
  } else if (p === "grok") {
    const s = services.grok;
    add(s.periodLabel || "7D", s.usagePercent, s.usageResetLocal);
    add("Month", s.monthlyPercent, s.monthlyResetLocal);
    for (const r of s.productUsage ?? []) add(r.label, r.percent);
    add(t("预付余额", "Prepaid"), undefined, undefined, formatPrepaidUsd(s.prepaidBalanceCents));
  } else if (p === "cursor") {
    const s = services.cursor;
    add("Total", s.includedPercent, s.usageResetLocal);
    add("Cursor", s.usagePercent, s.usageResetLocal);
    add("API", s.apiPercent, s.usageResetLocal);
    add("On-demand", s.onDemandPercent, s.usageResetLocal);
    add("Grok Bot", s.grokBotPercent, s.grokBotResetLocal);
  } else {
    const s = services.deepseek;
    const amount = (n?: number) =>
      n == null || s.observedDate !== today ? "—" : "≈ " + currency(s.currency) + n.toFixed(2);
    add(t("近 7 天", "Last 7D"), undefined, undefined, amount(s.observedWeek));
    add(t("今日", "Today"), undefined, undefined, amount(s.observedToday));
  }
  return list;
}
function currency(code?: string) {
  return code === "USD" ? "$" : code === "CNY" ? "¥" : code || "";
}

export function card(p: Provider, summary: UsageSummary, t: Labels, today: string) {
  const s: typeof missing & {
    resetCreditsAvailable?: number;
    resetCreditsExpireLocal?: string;
    plan?: string;
    cooldownUntilLocal?: string;
    periodCaption?: string;
  } = summary.services[p] ?? missing;
  const rows = metrics(p, summary.services, t, today);
  const cash = p === "deepseek";
  const amt = summary.services.deepseek.balance;
  const balance = cash && amt?.trim() && Number.isFinite(Number(amt)) ? Number(amt) : undefined;
  const peak = Math.max(0, ...rows.map((r) => r.percent ?? 0));
  const primary = cash
    ? undefined
    : (rows.find((r) => (r.percent ?? 0) >= 100) ?? rows.find((r) => r.percent != null));
  if (primary && primary !== rows[0]) rows.unshift(...rows.splice(rows.indexOf(primary), 1));
  const value = primary?.percent;
  const credits = "resetCreditsAvailable" in s ? s.resetCreditsAvailable : undefined;
  const expiry = "resetCreditsExpireLocal" in s ? s.resetCreditsExpireLocal : undefined;
  const plan = "plan" in s ? s.plan : undefined;
  const status = s.status.toUpperCase();
  const auth = /AUTH|LOGIN|CREDENTIAL|ACCOUNT MISMATCH|KEY MISSING|NOT CONFIG|SESSION|FORBIDDEN/.test(status);
  const loading = /AWAITING|LOADING|REFRESHING/.test(status);
  const error = auth || /ERROR|FAILED|UNAVAILABLE|OFFLINE|RATE LIMITED|COOLDOWN/.test(status);
  const limit = peak >= 100 || /INSUFFICIENT|EXHAUSTED|DEPLETED/.test(status) || (balance != null && balance <= 0);
  const mood = error
    ? "error"
    : limit || peak >= 88
      ? "over"
      : peak >= 70
        ? "tense"
        : peak >= 35
          ? "focus"
          : "idle";
  const state = loading
    ? t("加载中", "Loading")
    : auth
      ? t("请登录", "Sign in")
      : error
        ? t("连接异常", "Error")
        : limit
          ? t("额度用尽", "Limit hit")
          : s.dataMayBeStale
            ? t("数据过期", "Stale")
            : s.fromCache
              ? t("缓存", "Cached")
              : "";
  const label = state || (cash ? t("账户余额", "Balance") : t("已用", "Used"));
  // Cursor historically uses the Grok character. Its blue panel and pointer identify an independent seat.
  const imageKey = p === "cursor" ? "grok" : p;
  const image = posters["./assets/posters/" + imageKey + (mood === "over" || error ? "-upset" : "") + ".webp"];
  const portrait = imageKey === "opencodego" && mood === "focus" ? "idle" : mood;
  const avatar = sprites["./assets/mascots-ip/" + imageKey + "-" + portrait + ".webp"];
  return {
    p,
    imageKey,
    name: names[p],
    color: colors[p],
    s,
    rows,
    cash,
    primary,
    value,
    balance,
    symbol: currency(summary.services.deepseek.currency),
    state,
    label,
    mood,
    error,
    limit,
    image,
    avatar,
    plan: plan || ({ deepseek: "API", opencodego: "GO" } as Record<string, string>)[p] || "",
    credits,
    expiry,
    timing: summary.diagnostics?.[p],
  };
}
export type Card = ReturnType<typeof card>;
