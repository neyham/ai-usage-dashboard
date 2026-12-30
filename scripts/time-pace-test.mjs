import assert from "node:assert/strict";
import {
  formatPrepaidUsd,
  formatResetWithCountdown,
  parseLocalReset,
  windowDurationMs,
  windowPacePercent,
} from "../src/timePace.ts";

// 1. 5H rolling window countdown & linear pace
{
  const now = new Date(2026, 11, 11, 10, 0, 0, 0); // Dec 11 10:00
  const reset = "12-11 12:30"; // 2.5h left of 5h -> 50% elapsed
  assert.equal(windowPacePercent("5H", reset, now), 50);
  assert.equal(formatResetWithCountdown("5H", reset, now), "RESET IN 2H 30M · 12-11 12:30");
}

// 2. 7D rolling window across Dec -> Jan year rollover
{
  const now = new Date(2026, 11, 30, 12, 0, 0, 0); // Dec 30 12:00
  const reset = "01-03 12:00"; // 4d left of 7d -> 3/7 (~43%) elapsed
  const parsed = parseLocalReset(reset, now);
  assert.equal(parsed?.getFullYear(), 2027);
  assert.equal(windowPacePercent("7D", reset, now), 43);
  assert.equal(formatResetWithCountdown("7D", reset, now), "RESET IN 4D · 01-03 12:00");
}

// 3. 31-day calendar month (Dec -> Jan): first 24h after reset MUST NOT vanish
{
  const now = new Date(2026, 11, 11, 12, 0, 0, 0); // Dec 11 12:00
  const reset = "01-11 08:00"; // 30d 20h remaining in a 31d month
  const target = parseLocalReset(reset, now);
  assert.ok(target);
  const durDays = (windowDurationMs("MONTH", target) ?? 0) / (24 * 60 * 60 * 1000);
  assert.equal(durDays, 31);
  assert.equal(windowPacePercent("MONTH", reset, now), 2); // clamped floor
  assert.equal(formatResetWithCountdown("MONTH", reset, now), "RESET IN 30D 20H · 01-11 08:00");
  // Cursor monthly labels share calendar-month duration
  assert.equal(windowPacePercent("TOTAL", reset, now), 2);
  assert.equal(windowPacePercent("CURSOR", reset, now), 2);
}

// 4. 28-day February: right after reset does not jump to 7%
{
  const now = new Date(2026, 1, 1, 1, 0, 0, 0); // Feb 1 01:00
  const reset = "03-01 00:00"; // 27d 23h left in a 28d cycle
  const target = parseLocalReset(reset, now);
  assert.ok(target);
  assert.equal((windowDurationMs("MONTH", target) ?? 0) / (24 * 60 * 60 * 1000), 28);
  assert.equal(windowPacePercent("MONTH", reset, now), 2);
}

// 5. Static fixtures far from `now` stay deterministic (no countdown, no pace)
{
  const now = new Date(2026, 11, 11, 10, 0, 0, 0);
  assert.equal(windowPacePercent("7D", "07-29 01:02", now), undefined);
  assert.equal(formatResetWithCountdown("7D", "07-29 01:02", now), "RESET 07-29 01:02");
}

// 6. Unknown window labels keep raw RESET label and skip pace
{
  const now = new Date(2026, 11, 11, 10, 0, 0, 0);
  assert.equal(windowPacePercent("PERIOD", "12-12 10:00", now), undefined);
  assert.equal(formatResetWithCountdown("PERIOD", "12-12 10:00", now), "RESET 12-12 10:00");
}

// 7. Prepaid balance formatting
{
  assert.equal(formatPrepaidUsd(undefined), undefined);
  assert.equal(formatPrepaidUsd(0), undefined);
  assert.equal(formatPrepaidUsd(-50), undefined);
  assert.equal(formatPrepaidUsd(1850), "$18.50");
  assert.equal(formatPrepaidUsd(5), "$0.05");
}

// 8. A live marker advances with time and disappears at reset.
{
  const now = new Date(2026, 11, 30, 9, 15);
  const reset = "12-30 11:45";
  assert.equal(windowPacePercent("5H", reset, now), 50);
  assert.equal(windowPacePercent("5H", reset, new Date(2026, 11, 30, 10, 0)), 65);
  assert.equal(windowPacePercent("5H", reset, new Date(2026, 11, 30, 11, 45)), undefined);
  assert.equal(windowPacePercent("5H", undefined, now), undefined);
}

console.log("PASS timePace unit tests (8 suites)");
