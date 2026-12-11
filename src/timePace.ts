/**
 * Pure helpers to turn local "MM-DD HH:mm" reset labels into:
 *   1. Relative countdown text ("3H 42M", "5D 9H") when the reset lies inside
 *      the active rolling window relative to `now`.
 *   2. Expected linear pace percentage (0–100) for the bar's pace tick.
 *
 * Static synthetic fixtures (whose dates may lie months away from `now`)
 * intentionally return `undefined` so demo/test snapshots stay deterministic.
 */

const FIXED_WINDOW_MS: Record<string, number> = {
  "5H": 5 * 60 * 60 * 1000,
  "7D": 7 * 24 * 60 * 60 * 1000,
};

const CALENDAR_MONTH_LABELS = new Set(["MONTH", "TOTAL", "CURSOR"]);

export function windowDurationMs(label: string, target?: Date): number | undefined {
  const normalized = label.trim().toUpperCase();
  const fixed = FIXED_WINDOW_MS[normalized];
  if (fixed !== undefined) return fixed;
  if (!CALENDAR_MONTH_LABELS.has(normalized)) return undefined;
  if (!target) return 30 * 24 * 60 * 60 * 1000;
  // Derive the real calendar-month cycle start by stepping back one month
  // (clamping month-end overflow, e.g. Mar 31 -> Feb 28/29).
  const start = new Date(target.getTime());
  const originalDay = start.getDate();
  start.setMonth(start.getMonth() - 1);
  if (start.getDate() !== originalDay) {
    start.setDate(0);
  }
  return Math.max(24 * 60 * 60 * 1000, target.getTime() - start.getTime());
}

export function parseLocalReset(reset: string | undefined, now: Date = new Date()): Date | null {
  if (!reset) return null;
  const match = /^(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/.exec(reset.trim());
  if (!match) return null;
  const month = Number(match[1]) - 1;
  const day = Number(match[2]);
  const hour = Number(match[3]);
  const minute = Number(match[4]);
  if (month < 0 || month > 11 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }

  const year = now.getFullYear();
  const candidates = [year - 1, year, year + 1].map(
    (candidateYear) => new Date(candidateYear, month, day, hour, minute, 0, 0),
  );
  // Pick the closest calendar instance to `now` (handles Dec -> Jan rollover cleanly).
  let best = candidates[1];
  let bestDist = Math.abs(best.getTime() - now.getTime());
  for (const candidate of candidates) {
    const dist = Math.abs(candidate.getTime() - now.getTime());
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

export function windowPacePercent(
  windowLabel: string,
  reset: string | undefined,
  now: Date = new Date(),
): number | undefined {
  const target = parseLocalReset(reset, now);
  if (!target) return undefined;
  const duration = windowDurationMs(windowLabel, target);
  if (!duration) return undefined;
  const remaining = target.getTime() - now.getTime();
  if (remaining <= 0 || remaining >= duration) {
    return undefined;
  }
  const elapsed = ((duration - remaining) / duration) * 100;
  return Math.max(2, Math.min(98, Math.round(elapsed)));
}

export function formatResetWithCountdown(
  windowLabel: string,
  reset: string | undefined,
  now: Date = new Date(),
): string | undefined {
  if (!reset) return undefined;
  const target = parseLocalReset(reset, now);
  const duration = target ? windowDurationMs(windowLabel, target) : undefined;
  if (!duration || !target) return `RESET ${reset}`;
  const remaining = target.getTime() - now.getTime();
  // Only prepend a live countdown when the reset lies within the active window.
  if (remaining <= 0 || remaining > duration + 60_000) {
    return `RESET ${reset}`;
  }
  const totalMinutes = Math.max(1, Math.round(remaining / 60_000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const countdown =
    days > 0
      ? hours > 0
        ? `${days}D ${hours}H`
        : `${days}D`
      : hours > 0
        ? minutes > 0
          ? `${hours}H ${minutes}M`
          : `${hours}H`
        : `${minutes}M`;
  return `RESET IN ${countdown} · ${reset}`;
}

/**
 * Format prepaid balance cents as USD. Zero is intentionally hidden because
 * proto3 omits zero prepaidBalance for X subscribers who have never loaded
 * prepaid credits, avoiding a noisy "$0.00" chip on every X card.
 */
export function formatPrepaidUsd(cents: number | undefined): string | undefined {
  if (typeof cents !== "number" || !Number.isFinite(cents) || cents <= 0) {
    return undefined;
  }
  return `$${(cents / 100).toFixed(2)}`;
}
