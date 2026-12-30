// Mirrors the Rust `UsageSummary` DTO emitted by the backend.
// The renderer only ever receives this sanitized shape — never tokens, keys,
// credential file contents, or raw API error bodies.

export type SummaryStatus = "idle" | "ok" | "refreshing" | "partial" | "error";

export type LaunchMode = "normal" | "fullscreen" | "screensaver";

export type WindowMode = Exclude<LaunchMode, "screensaver">;

export interface EnabledProviders {
  codex: boolean;
  claude: boolean;
  deepseek: boolean;
  grok: boolean;
  cursor: boolean;
  antigravity: boolean;
  /** Absent in configs saved before OpenCode Go support. */
  opencodego?: boolean;
}

export interface ClaudeService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  cooldownUntilLocal?: string;
  plan?: string;
  fiveHourPercent?: number;
  sevenDayPercent?: number;
  fiveHourResetLocal?: string;
  sevenDayResetLocal?: string;
  extraUsagePercent?: number;
  resetCreditsAvailable?: number;
  resetCreditsExpireLocal?: string;
}

export interface CodexService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  plan?: string;
  fiveHourPercent?: number;
  sevenDayPercent?: number;
  fiveHourResetLocal?: string;
  sevenDayResetLocal?: string;
  resetCreditsAvailable?: number;
  resetCreditsExpireLocal?: string;
}

export interface DeepSeekService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  currency?: string;
  balance?: string;
  observedToday?: number;
  observedWeek?: number;
  observedDate?: string;
}

export interface GrokService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  plan?: string;
  usagePercent?: number;
  periodLabel?: string;
  periodCaption?: string;
  usageResetLocal?: string;
  monthlyPercent?: number;
  monthlyResetLocal?: string;
  resetCreditsAvailable?: number;
  resetCreditsExpireLocal?: string;
  /** The weekly pool is shared beyond Grok Build (The X Subscription). */
  unified?: boolean;
  productUsage?: { label: string; percent: number }[];
  /** Prepaid Additional Usage credit in USD cents. */
  prepaidBalanceCents?: number;
}

export interface CursorService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  plan?: string;
  usagePercent?: number;
  usageResetLocal?: string;
  includedPercent?: number;
  apiPercent?: number;
  onDemandPercent?: number;
  grokBotPercent?: number;
  grokBotResetLocal?: string;
}

export interface AntigravityQuotaGroup {
  label: string;
  fiveHourPercent?: number;
  sevenDayPercent?: number;
  fiveHourResetLocal?: string;
  sevenDayResetLocal?: string;
}

export interface AntigravityService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  plan?: string;
  fiveHourPercent?: number;
  sevenDayPercent?: number;
  fiveHourResetLocal?: string;
  sevenDayResetLocal?: string;
  claudeFiveHourPercent?: number;
  claudeSevenDayPercent?: number;
  claudeFiveHourResetLocal?: string;
  claudeSevenDayResetLocal?: string;
  extraGroups?: AntigravityQuotaGroup[];
}

export interface OpenCodeGoService {
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
  rollingPercent?: number;
  weeklyPercent?: number;
  monthlyPercent?: number;
  rollingResetLocal?: string;
  weeklyResetLocal?: string;
  monthlyResetLocal?: string;
}

export interface Services {
  codex: CodexService;
  claude: ClaudeService;
  deepseek: DeepSeekService;
  grok: GrokService;
  cursor: CursorService;
  antigravity: AntigravityService;
  opencodego?: OpenCodeGoService;
}

export interface CardTiming {
  lastSuccess: string | null;
  retryAt: string | null;
  cooldownUntil: string | null;
  watchingAuth: boolean;
}

export interface UsageSummary {
  diagnostics?: Partial<Record<keyof Services, CardTiming>>;
  refreshedAt: string | null;
  status: SummaryStatus;
  enabledProviders: EnabledProviders;
  services: Services;
}
