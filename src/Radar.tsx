import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Zap } from "lucide-react";
import { names, type Provider, type Labels } from "./cards";

export interface Announcement {
  provider: Provider;
  kind: "scheduled" | "reset" | "grant";
  at: string;
  source: string;
  post?: string;
  text: string;
  uncertain: boolean;
  checked: string;
}
const providers: Provider[] = ["codex", "antigravity", "claude", "grok"];
const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
const date = (s: string) =>
  new Date(s).toLocaleString(document.documentElement.lang, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
function when(at: string, now: Date, t: Labels) {
  const d = new Date(at),
    diff = day(d) - day(now);
  return diff > 1
    ? date(at)
    : (diff === 1 ? t("明日", "Tomorrow") : t("今日", "Today")) +
        " " +
        d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
export function useRadar(now: Date) {
  const [events, set] = useState<Announcement[]>([]);
  useEffect(() => {
    let dead = false;
    const fetch = () =>
      invoke<Announcement[]>("get_reset_radar")
        .then((data) => {
          if (!dead && Array.isArray(data)) set(data);
        })
        .catch(() => {
          /* Quota refresh is independent. */
        });
    void fetch();
    const timer = setInterval(fetch, 20 * 60000);
    return () => {
      dead = true;
      clearInterval(timer);
    };
  }, []);
  const [asOf, check] = useState(() => Date.now());
  const deadline = Math.min(
    ...events.filter((e) => e.kind === "scheduled" && Date.parse(e.at) > asOf).map((e) => Date.parse(e.at)),
  );
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const id = setTimeout(() => check(Date.now()), Math.min(2147483647, Math.max(10, deadline - Date.now() + 10)));
    return () => clearTimeout(id);
  }, [deadline, asOf]);
  return events.filter((e) => e.kind !== "scheduled" || Date.parse(e.at) > Math.max(asOf, now.getTime()));
}
type Context = { now: Date; t: Labels; events: Announcement[] };
export function Alert({ p, events, now, t, open }: Context & { p: Provider; open: () => void }) {
  const e = events.find((e) => e.provider === p && e.kind === "scheduled");
  return e ? (
    <button className="bulletin" onClick={open} aria-haspopup="dialog">
      <Zap fill="currentColor" />
      <span>
        {t("预计 ", "Est. reset · ")}
        {when(e.at, now, t)}
        {t(" 全员重置", "")}
      </span>
    </button>
  ) : null;
}
export function Radar({ events, now, t, start }: Context & { start: Provider }) {
  const [selected, select] = useState(providers.includes(start) ? start : "codex");
  const [failed, setFailed] = useState(false);
  const rows = events.filter((e) => e.provider === selected);
  const next = rows.find((e) => e.kind === "scheduled"),
    last = rows.find((e) => e.kind === "reset"),
    grant = rows.find((e) => e.kind === "grant");
  const active = next || last || grant;
  const link = (url: string, caption: string) => (
    <button className="link" onClick={() => invoke("open_reset_source", { url }).catch(() => setFailed(true))}>
      {caption} ↗
    </button>
  );
  const history = (e: Announcement, label: string) => {
    const n = day(now) - day(new Date(e.at));
    return (
      <div className="history">
        <span>{label}</span>
        <b>{date(e.at)}</b>
        <span>{n ? t(n + " 天前", n === 1 ? "Yesterday" : n + " days ago") : t("今天", "Today")}</span>
      </div>
    );
  };
  return (
    <>
      <div className="radarTabs">
        {providers.map((p) => (
          <button key={p} onClick={() => select(p)} aria-pressed={p === selected}>
            {names[p]}
          </button>
        ))}
      </div>
      {active ? (
        <>
          <h3>
            {next
              ? t("预计全员重置", "Estimated global reset")
              : active.uncertain
                ? t("最近重置记录", "Last reported reset")
                : last
                  ? t("上次全员重置", "Last global reset")
                  : t("重置机会", "Reset grant")}
          </h3>
          <div className="due">{next ? when(next.at, now, t) : date(active.at)}</div>
          <div className="localzone">
            {Intl.DateTimeFormat().resolvedOptions().timeZone} ·{" "}
            {new Date(active.at).toLocaleTimeString("en", { timeZoneName: "shortOffset" }).split(" ").pop()}
          </div>
          {next && (
            <p>{t("追踪站估算的时间，实际生效以账户为准。", "Tracker estimate. Check your account to confirm.")}</p>
          )}
          {active.uncertain && <p>{t("公告未说明覆盖范围。", "Scope not specified.")}</p>}
          {active.post && (
            <div className="source">
              @{active.post.split("/")[3]} {link(active.post, t("查看原帖", "View post"))}
            </div>
          )}
          {active.text && <blockquote>{active.text}</blockquote>}
          {last && history(last, t("最近重置", "Last reset"))}
          {grant && (!last || grant.at > last.at) && (
            <>
              {history(grant, t("手动领取", "Manual grant"))}
              {grant.post && link(grant.post, t("领取说明", "Grant details"))}
            </>
          )}
          <div className="asof">
            {t("采集快照", "Snapshot")} · {date(active.checked)} {link(active.source, active.source.split("/")[2])}
          </div>
        </>
      ) : (
        <p>{t("暂无可核实的记录", "No verified records available.")}</p>
      )}
      {failed && <p role="alert">{t("链接无法打开", "Unable to open link")}</p>}
    </>
  );
}
