import type { CSSProperties } from "react";
import { Box, Wallet, Layers, Terminal, Moon, Command, MousePointer2 } from "lucide-react";
import { ids, clamp, pct, type Card, type Labels, type Metric } from "./cards";
import { Alert, type Announcement } from "./Radar";
import { formatResetWithCountdown, windowPacePercent } from "./timePace";

function Poster({ src }: { src: string }) {
  return (
    <div className="poster" aria-hidden>
      <div className="design">
        <div className="keyprint">
          <img src={src} alt="" />
        </div>
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
          <path d="M-10 377 1090 8M-10 687 1090 318" stroke="var(--white)" strokeWidth="3" fill="none" />
          <path fill="var(--white)" d="M-14 685 310 579 -14 705Z" />
        </svg>
      </div>
      <div className="grain" />
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none">
        <path className="paper" d="M0 770 980 583 980 1000H0Z" />
        <path className="ink" d="M0 783 1000 592 1000 1000H0Z" />
      </svg>
    </div>
  );
}
function Score({ c, small }: { c: Card; small: boolean }) {
  const amount = c.balance?.toFixed(2).split(".");
  const digits = c.cash ? amount?.[0].length : c.value == null ? 0 : Math.round(c.value).toString().length;
  const fit = c.cash && digits && digits > 2 ? Math.min((small ? 25 : 34) / (digits + 0.9), small ? 6 : 10) : 0;
  return (
    <span
      style={fit ? { fontSize: fit + "cqw" } : undefined}
      className={(small ? "score" : "figure") + (c.cash ? " cash" : "") + ((digits ?? 0) >= 3 ? " triple" : "")}
    >
      {amount ? (
        <>
          <em>{c.symbol}</em>
          {amount[0]}
          <small>.{amount[1]}</small>
        </>
      ) : c.value != null ? (
        <>
          {Math.round(c.value)}
          <em>%</em>
        </>
      ) : (
        "—"
      )}
    </span>
  );
}
function windowLabel(metric: Metric) {
  return metric.label.slice(metric.label.lastIndexOf(" ") + 1);
}

function Bar({ metric, now }: { metric?: Metric; now: Date }) {
  const pace = metric?.percent == null ? undefined : windowPacePercent(windowLabel(metric), metric.reset, now);
  return (
    <div className="bar" aria-hidden>
      <i style={{ width: clamp(metric?.percent ?? 0) + "%" }} />
      {pace != null && <span className="pace" style={{ left: pace + "%" }} />}
    </div>
  );
}
const brief = (r?: Metric) => (r ? r.label + " " + (r.value ?? pct(r.percent)) : "");
function Lanes({ c, grid, t, now }: Pick<Props, "c" | "grid" | "t" | "now">) {
  const rows = c.rows;
  if (c.cash)
    return (
      <div className="stats money">
        {rows.map((r) => (
          <div className="footinfo" key={r.label}>
            <b>{r.label}</b>
            {r.value}
          </div>
        ))}
      </div>
    );
  if (!rows.length)
    return (
      <div className="stats">
        <div className="bottom">{c.s.status}</div>
      </div>
    );
  const shown = grid ? [c.primary ?? rows[0]] : rows.slice(0, 3);
  return (
    <div className="stats" data-lanes={shown.length}>
      {shown.map((r, j) => (
        <div className="lane" key={j}>
          <div className="footinfo">
            <b>{grid ? brief(rows.find((m) => m !== r)) : r === c.primary ? r.label : brief(r)}</b>
            <span>{r.reset ? (grid ? "" : t("重置 ", "Reset ")) + r.reset : r.value || ""}</span>
          </div>
          {r.percent != null && <Bar metric={r} now={now} />}
        </div>
      ))}
    </div>
  );
}
interface Props {
  c: Card;
  t: Labels;
  grid: boolean;
  active: boolean;
  count: number;
  index: number;
  now: Date;
  events: Announcement[];
  open: () => void;
  onClick: () => void;
}
export function Panel({ c, t, grid, active, count, index, onClick, now, ...alert }: Props) {
  const i = ids.indexOf(c.p);
  const small = !grid && !active;
  const Icon = [Box, Wallet, Layers, Moon, Command, Terminal, MousePointer2][i];
  const secondary = c.rows.find((r) => (c.cash ? r === c.rows[1] : r !== c.primary));
  const style = {
    "--accent": c.color,
    "--ey": [-48, -47, -44, -40, -52, -46, -44][i] + "%",
    "--step": count < 3 ? "4%" : 10.4 * (1 - index / (count - 2)) + "%",
  } as CSSProperties;
  const label = (c.state || c.cash ? "" : (c.primary?.label || "") + " ") + c.label;
  const figure = <Score c={c} small={small} />;
  return (
    <article
      className={(small ? "side" : "hero") + (c.limit ? " limit" : "")}
      data-id={i}
      data-provider={c.p}
      data-mood={c.mood}
      style={style}
    >
      <button
        className="pick"
        aria-label={c.name + " · " + label + " " + (c.cash ? (c.balance ?? "") : pct(c.value))}
        onClick={onClick}
        title={active ? t("查看所有额度与连接状态", "All quotas and connection status") : c.name}
      />
      {active ? (
        <>
          <Poster src={c.image} />
          <div className="leadbox">
            <div className="tremor">
              <img alt="" className="lead" src={c.image} />
            </div>
          </div>
        </>
      ) : (
        <>
          <div className={small ? "cut" : "wash"} />
          <div className="avatar">
            <img src={c.avatar} alt="" />
          </div>
        </>
      )}
      {small ? (
        <div className="tiny">
          <div className="reading">
            <h2 className="sidename">{c.name}</h2>
            {figure}
          </div>
          {!c.cash && <Bar metric={c.primary} now={now} />}
          <div className="meta">
            <b>{label}</b>
            <span>{brief(secondary)}</span>
          </div>
        </div>
      ) : (
        <>
          <div className="heading">
            <div className="byline">
              <Icon />
              {c.plan || (c.p === "antigravity" ? "AI" : c.name)}
            </div>
            <h2>{c.name}</h2>
          </div>
          <div className="readout">
            <div className="status">{label}</div>
            {figure}
            <Lanes c={c} grid={grid} t={t} now={now} />
          </div>
          {active && (
            <div className="extras">
              {c.credits != null && c.credits > 0 && (
                <span>
                  {t("重置券", "Banked resets")} × {c.credits}
                </span>
              )}
              {c.rows.length > 3 && (
                <span>
                  +{c.rows.length - 3} {t("项", "more")} ↗
                </span>
              )}
              {c.s.fromCache && c.error && <span>{t("缓存", "Cached")}</span>}
            </div>
          )}
        </>
      )}
      <Alert {...alert} now={now} p={c.p} t={t} />
    </article>
  );
}
export function Details({
  c,
  t,
  now,
  retry,
  busy,
}: {
  c: Card;
  t: Labels;
  now: Date;
  retry: () => void;
  busy: boolean;
}) {
  const timing = c.timing;
  return (
    <>
      <div className="source">
        {c.plan} · {c.s.status} {c.s.fromCache && t("缓存", "Cached")} {c.s.dataMayBeStale && t("可能过期", "Stale")}
      </div>
      {"periodCaption" in c.s && <p>{c.s.periodCaption}</p>}
      {c.rows.map((r, i) => (
        <div key={i} className="metric">
          <div className="actions">
            <b>{r.label}</b>
            <strong>{r.value || pct(r.percent)}</strong>
          </div>
          {r.percent != null && <Bar metric={r} now={now} />}
          <small>
            {formatResetWithCountdown(windowLabel(r), r.reset, now)
              ?.replace("RESET IN", t("距离重置", "Reset in"))
              .replace("RESET", t("重置", "Reset"))}
          </small>
        </div>
      ))}
      {c.cash && (
        <p>
          {t(
            "支出按本机记录的余额下降估算，充值、赠金过期与离线时段会影响结果。无连续采样时显示横线。",
            "Estimates use observed balance drops. Top-ups, expiring credits and offline periods can affect them. A dash means insufficient samples.",
          )}
        </p>
      )}
      {c.credits != null && (
        <p>
          {t("重置券", "Banked resets")} × {c.credits} {c.expiry && t("到期 ", "Expires ")}
          {c.expiry}
        </p>
      )}
      {"cooldownUntilLocal" in c.s && c.s.cooldownUntilLocal && (
        <p>
          {t("冷却至", "Cooldown until")} {c.s.cooldownUntilLocal}
        </p>
      )}
      {timing && (
        <>
          {timing.lastSuccess && (
            <p>
              {t("上次成功", "Last success")} {new Date(timing.lastSuccess).toLocaleString()}
            </p>
          )}
          {timing.retryAt && (
            <p>
              {t("自动重试", "Retry")} {new Date(timing.retryAt).toLocaleString()}
            </p>
          )}
          {timing.cooldownUntil && (
            <p>
              {t("冷却至", "Cooldown until")} {new Date(timing.cooldownUntil).toLocaleString()}
            </p>
          )}
          {timing.watchingAuth && <p>{t("等待本机凭据更新", "Watching local sign-in")}</p>}
        </>
      )}
      <button className="confirm" disabled={busy} onClick={retry}>
        {busy ? "…" : t("刷新此服务", "Refresh service")}
      </button>
    </>
  );
}
