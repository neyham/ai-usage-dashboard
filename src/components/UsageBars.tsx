import { useEffect, useState } from "react";
import type { MascotMood } from "../mascot";
import { formatResetWithCountdown, windowPacePercent } from "../timePace";
import type { RingWindow } from "./RingGauge";

function useMinuteTick(enabled: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const start = () => {
      if (timer !== undefined || document.hidden) return;
      timer = window.setInterval(() => setNow(new Date()), 60_000);
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        setNow(new Date());
        start();
      }
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled]);
  return now;
}

export function pickHeadlineWindow<T extends { label: string; percent: number; unknown?: boolean; group?: string }>(
  windows: T[],
  featuredLabel?: string,
): T | undefined {
  const known = windows.filter((win) => !win.unknown);
  if (known.length === 0) return undefined;
  if (featuredLabel) {
    const firstFeatured = known.find((win) => win.label === featuredLabel);
    if (firstFeatured) {
      return firstFeatured;
    }
  }
  return known.reduce((best, win) => (win.percent > best.percent ? win : best), known[0]);
}

function peakTagText(win: BarWindow): string {
  return win.label;
}

type BarWindow = RingWindow & {
  reset?: string;
  unknown?: boolean;
  /** Heading for a run of bars that share a quota group. */
  group?: string;
  /** Parts that add up to this bar, drawn as one stacked fill. */
  segments?: { label: string; percent: number }[];
};

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatPercent(value: number): string {
  const pct = clampPercent(value);
  return pct > 0 && pct < 1 ? pct.toFixed(1) : String(Math.round(pct));
}

function toneOf(percent: number): "ok" | "warn" | "danger" {
  if (percent >= 88) return "danger";
  if (percent >= 70) return "warn";
  return "ok";
}

export function UsageBars({
  windows,
  mood,
  balance,
  prepaid,
  skin = "ip",
  ariaLabel,
  featuredLabel,
}: {
  windows: BarWindow[];
  mood: MascotMood;
  balance?: { currency?: string; amount?: string };
  prepaid?: string;
  skin?: "ip" | "ring";
  ariaLabel?: string;
  featuredLabel?: string;
}) {
  const now = useMinuteTick(!balance && windows.some((win) => Boolean(win.reset)));

  if (balance) {
    return (
      <div className="ip-bars" data-kind="balance" data-skin={skin}>
        {skin === "ip" && <span className="ip-bar-group">BALANCE</span>}
        <div className={`ip-bars-peak${mood === "over" ? " is-pulse" : ""}`}>
          <span className="balance-amount">
            <span className="balance-currency">{balance.currency ?? ""}</span>
            <span
              className={`balance-number${(balance.amount ?? "").length > 12 ? " balance-number-long" : ""}`}
            >
              {balance.amount ?? "--"}
            </span>
          </span>
        </div>
        {skin === "ring" && <span className="balance-caption">API BALANCE</span>}
      </div>
    );
  }

  if (windows.length === 0) {
    return (
      <div className="ip-bars" data-empty="true" data-skin={skin}>
        <span className="usage-unavailable">USAGE DATA UNAVAILABLE</span>
      </div>
    );
  }

  const peakWindow = pickHeadlineWindow(windows, featuredLabel);
  const peak = peakWindow?.percent ?? null;
  const peakTone = peak == null ? undefined : toneOf(peak);
  return (
    <div
      className="ip-bars"
      role="group"
      data-tone={peakTone}
      data-skin={skin}
      data-count={String(windows.length)}
      aria-label={ariaLabel}
    >
      {skin === "ip" && (
        <div className="ip-bars-head">
          <div
            className={`ip-bars-peak${peakTone === "danger" ? " is-pulse" : ""}`}
            data-tone={peakTone}
          >
            {peak == null ? "--" : formatPercent(peak)}
            <i>%</i>
            {peakWindow && (
              <span className="ip-bars-peak-tag">{peakTagText(peakWindow)}</span>
            )}
          </div>
          {prepaid && (
            <span className="ip-prepaid-chip" aria-label={`Prepaid credit ${prepaid}`}>
              PREPAID · {prepaid}
            </span>
          )}
        </div>
      )}
      {windows.map((win, index) => {
        const segments = win.unknown ? [] : (win.segments ?? []);
        const heading = win.group && win.group !== windows[index - 1]?.group ? win.group : undefined;
        const pace = win.unknown ? undefined : windowPacePercent(win.label, win.reset, now);
        const resetText = formatResetWithCountdown(win.label, win.reset, now);
        return (
          <div
            key={`${win.group ?? ""}:${win.label}`}
            className="ip-bar"
            data-window={win.label}
            data-tone={win.unknown ? undefined : toneOf(win.percent)}
            data-group-start={heading ? "true" : undefined}
            data-segmented={segments.length > 0 ? "true" : undefined}
          >
            {heading && <span className="ip-bar-group">{heading}</span>}
            <div className="ip-bar-meta">
              <span className="ip-bar-label">{win.label}</span>
              <span className="ip-bar-percent">
                {win.unknown ? "--" : formatPercent(win.percent)}
                <i>%</i>
              </span>
            </div>
            <div className="ip-bar-track">
              {segments.length > 0 ? (
                segments.map((seg, segIndex) => (
                  <i
                    key={seg.label}
                    className="ip-bar-fill ip-bar-seg"
                    data-seg={String(segIndex)}
                    style={{ width: `${clampPercent(seg.percent)}%` }}
                  />
                ))
              ) : (
                <i
                  className="ip-bar-fill"
                  style={{ width: `${win.unknown ? 0 : clampPercent(win.percent)}%` }}
                />
              )}
              {pace != null && (
                <span
                  className="ip-bar-pace"
                  style={{ left: `${pace}%` }}
                  aria-hidden
                />
              )}
            </div>
            {segments.length > 0 && (
              <span className="ip-bar-segs">
                {segments.map((seg, segIndex) => (
                  <span key={seg.label} className="ip-bar-seg-key" data-seg={String(segIndex)}>
                    {seg.label} {formatPercent(seg.percent)}
                  </span>
                ))}
              </span>
            )}
            <span className="ip-bar-reset">{resetText ?? "\u00a0"}</span>
          </div>
        );
      })}
      {skin === "ring" && prepaid && (
        <span className="ip-prepaid-chip" aria-label={`Prepaid credit ${prepaid}`}>
          PREPAID · {prepaid}
        </span>
      )}
    </div>
  );
}
