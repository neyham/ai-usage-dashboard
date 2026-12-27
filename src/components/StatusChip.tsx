// Per-panel status derived from the backend status and cache freshness flags.

import { useRef } from "react";
import type { CardTiming } from "../types";

function timestamp(value: string) {
  return new Date(value).toLocaleString();
}

export function StatusChip({
  title,
  timing,
  busy,
  onRetry,
  status,
  fromCache,
  dataMayBeStale,
}: {
  title: string;
  timing?: CardTiming;
  busy?: boolean;
  onRetry?: () => void;
  status: string;
  fromCache: boolean;
  dataMayBeStale: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const normalized = status.trim().toUpperCase();
  let cls = "chip-error";
  let tag = "ERROR";
  const authIssue =
    /AUTH|LOGIN|ACCOUNT MISMATCH|REFRESH|KEY MISSING|NOT CONFIG|CREDENTIAL|SESSION EXPIRED|ACCESS UNAVAILABLE|TEAM USAGE UNAVAILABLE/.test(
      normalized,
    );
  // A spent quota (e.g. OpenCode Go "QUOTA EXHAUSTED") is a limit, not a fault.
  const rateIssue = /RATE|LIMIT|COOLDOWN|EXHAUSTED/.test(normalized);
  const explicitError = /ERROR|FAILED|OFFLINE|UNAVAILABLE/.test(normalized);
  if (authIssue) {
    cls = "chip-auth";
    tag = "AUTH";
  } else if (rateIssue) {
    cls = "chip-warn";
    tag = "LIMIT";
  } else if (explicitError && !fromCache) {
    cls = "chip-error";
    tag = "ERROR";
  } else if (dataMayBeStale) {
    cls = "chip-stale";
    tag = "STALE";
  } else if (fromCache) {
    cls = "chip-cache";
    tag = "CACHED";
  } else if (normalized === "NOMINAL") {
    cls = "chip-ok";
    tag = "ONLINE";
  } else if (/AWAITING|IDLE|STANDBY/.test(normalized)) {
    cls = "chip-idle";
    tag = "WAIT";
  }

  const badge = (
    <>
      <span className="chip-dot" aria-hidden />
      <span className="chip-tag">{tag}</span>
      <span className="chip-text">{status}</span>
    </>
  );
  const label = tag + ": " + status;
  if (!onRetry) return <div className={"chip " + cls} role="status" aria-label={label}>{badge}</div>;
  const cooling = timing?.cooldownUntil && Date.parse(timing.cooldownUntil) > Date.now();
  return (
    <>
      <button type="button" className={"chip " + cls} aria-label={label} title={title + " · Details and refresh"}
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>{badge}</button>
      <dialog ref={dialog} className="card-details" aria-label={title + " sync details"}>
        <h2>{title} · {status}</h2>
        {fromCache && <p>Showing the last saved reading.</p>}
        {normalized === "API ERROR" && <p>The latest usage request failed.</p>}
        {normalized === "ACCOUNT MISMATCH" && <p>The local account differs from the selected account.</p>}
        {timing?.watchingAuth && <p>Watching for a local Codex credential update. Refresh resumes when it changes.</p>}
        <dl>
          <dt>Last successful sync</dt><dd>{timing?.lastSuccess ? timestamp(timing.lastSuccess) : "No reading yet"}</dd>
          {timing?.retryAt && <><dt>Scheduled retry</dt><dd>{timestamp(timing.retryAt)}</dd></>}
          {timing?.cooldownUntil && <><dt>Rate limit until</dt><dd>{timestamp(timing.cooldownUntil)}</dd></>}
        </dl>
        <form method="dialog">
          <button type="submit">Close</button>
          <button type="button" disabled={busy || !!cooling} onClick={onRetry}>
            {busy ? "Syncing…" : "Refresh " + title}
          </button>
        </form>
      </dialog>
    </>
  );
}
