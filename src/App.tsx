import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Ellipsis, Columns2, LayoutGrid, Radar as RadarIcon, Settings as Gear, X } from "lucide-react";
import type { UsageSummary, LaunchMode, WindowMode, EnabledProviders } from "./types";
import { card, localDay, visible, type Provider, type Labels } from "./cards";
import { useRadar, Radar } from "./Radar";
import { Panel, Details } from "./Panel";
import { Settings } from "./Settings";
import { News } from "./News";

const empty = { status: "AWAITING DATA", fromCache: false, dataMayBeStale: false };
const EMPTY: UsageSummary = {
  refreshedAt: null,
  status: "idle",
  enabledProviders: { codex: true, claude: true, deepseek: true, grok: false, cursor: false, antigravity: false },
  services: {
    codex: empty,
    claude: empty,
    deepseek: empty,
    grok: empty,
    cursor: empty,
    antigravity: empty,
    opencodego: empty,
  },
};
export interface Preferences {
  windowMode: WindowMode;
  lowPowerMode: boolean;
  deepseekKeySaved: boolean;
  enabledProviders: EnabledProviders;
}
function Modal({
  title,
  children,
  close,
  busy,
}: {
  title: ReactNode;
  children: ReactNode;
  close: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="cap">
        <h2 id="title">{title}</h2>
        <button aria-label="Close" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      <div className="body">{children}</div>
    </dialog>
  );
}
function read(name: string) {
  try {
    return localStorage.getItem("encore." + name);
  } catch {
    return null;
  }
}
function remember(name: string, value: string) {
  try {
    localStorage.setItem("encore." + name, value);
  } catch {
    /* private browsing */
  }
}
export default function App() {
  const [summary, setSummary] = useState(EMPTY);
  const [launchMode, setLaunchMode] = useState<LaunchMode>("normal");
  const [lowPowerMode, setLowPowerMode] = useState(false);
  const [judgeDemo, setJudgeDemo] = useState(false);
  const [deepseekKeySaved, setDeepseekKeySaved] = useState(false);
  const [ready, setReady] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);
  const refreshPendingRef = useRef(false),
    refreshTimerRef = useRef<number | null>(null);
  const [language, setLanguage] = useState(() => read("language") || "auto");
  const [view, setView] = useState(() => (read("view") === "grid" ? "grid" : "focus"));
  const [selected, select] = useState<Provider>("codex");
  const [modal, show] = useState<"settings" | "radar" | "details" | "news" | null>(null);
  const [saving, setSaving] = useState(false);
  const [radarStart, start] = useState<Provider>("codex");
  const [news, setNews] = useState(() => read("news") !== "off");
  const [tools, toggle] = useState(false);
  const corner = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLButtonElement>(null);
  const [now, tick] = useState(() => new Date());
  const [hidden, hide] = useState(document.hidden);
  const chinese = language === "zh" || (language === "auto" && /^zh/i.test(navigator.language));
  const t: Labels = (zh, en) => (chinese ? zh : en);
  const events = useRadar(now);
  const next = events.find((e) => e.kind === "scheduled");
  const enabled = visible(summary);
  const focus = enabled.includes(selected) ? selected : enabled[0];
  const grid = view === "grid";
  const screensaver = launchMode === "screensaver";

  const activate = (p: Provider) => {
    select(p);
    setView("focus");
  };
  const openRadar = (p: Provider) => {
    start(p);
    show("radar");
  };
  useEffect(() => {
    remember("view", view);
  }, [view]);
  useEffect(() => {
    document.documentElement.lang = chinese ? "zh-CN" : "en";
  }, [chinese]);
  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      hide(document.hidden);
      const date = new Date();
      tick(date);
      if (!document.hidden) timer = window.setTimeout(update, 60000 - (date.getTime() % 60000));
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  useEffect(() => {
    if (!tools) return;
    const dismiss = (event: Event) => {
      if (!corner.current?.contains(event.target as Node)) toggle(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [tools]);
  useEffect(() => {
    let active = true;
    Promise.all([
      invoke<LaunchMode>("launch_mode"),
      invoke<boolean>("judge_demo"),
      invoke<boolean>("low_power_mode"),
      invoke<boolean>("deepseek_key_saved"),
    ])
      .then(([mode, demo, power, key]) => {
        if (!active) return;
        setLaunchMode(mode);
        setJudgeDemo(demo);
        setLowPowerMode(power);
        setDeepseekKeySaved(key);
        setReady(true);
      })
      .catch(() => {
        if (active) setUiError("SETTINGS OFFLINE");
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const move = (e: KeyboardEvent) => {
      if (tools || modal || screensaver || !enabled.length || e.altKey || e.ctrlKey || e.metaKey) return;
      const delta = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (delta) {
        e.preventDefault();
        activate(enabled[(enabled.indexOf(focus) + delta + enabled.length) % enabled.length]);
      }
    };
    window.addEventListener("keydown", move);
    return () => window.removeEventListener("keydown", move);
  }, [enabled, focus, modal, screensaver, tools]);
  const finishRefresh = useCallback(() => {
    refreshPendingRef.current = false;
    setIsRefreshing(false);
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  const refresh = useCallback(
    async (provider?: Provider) => {
      if (refreshPendingRef.current) return;

      refreshPendingRef.current = true;
      setIsRefreshing(true);
      setUiError(null);
      refreshTimerRef.current = window.setTimeout(() => {
        refreshPendingRef.current = false;
        refreshTimerRef.current = null;
        setIsRefreshing(false);
        setUiError("REFRESH TIMED OUT");
      }, 180_000);

      try {
        const started = await invoke<boolean>("refresh_now", { provider: provider ?? null });
        if (!started) finishRefresh();
      } catch (err) {
        console.error("refresh_now failed", err);
        finishRefresh();
        setUiError("REFRESH COMMAND FAILED");
      }
    },
    [finishRefresh],
  );

  useEffect(() => {
    let disposed = false;
    let receivedLiveSummary = false;
    let unlisten: (() => void) | undefined;

    const initialize = async () => {
      try {
        const stopListening = await listen<UsageSummary>("summary", (event) => {
          if (disposed) return;
          receivedLiveSummary = true;
          setSummary(event.payload);
          setUiError(null);
          if (event.payload.status === "refreshing") {
            setIsRefreshing(true);
          } else {
            finishRefresh();
          }
        });
        if (disposed) {
          stopListening();
          return;
        }
        unlisten = stopListening;
      } catch (err) {
        console.error("summary listener failed", err);
        if (!disposed) setUiError("LIVE UPDATE CHANNEL OFFLINE");
      }

      try {
        const initialSummary = await invoke<UsageSummary>("get_summary");
        if (!disposed && !receivedLiveSummary) setSummary(initialSummary);
      } catch (err) {
        console.error("get_summary failed", err);
        if (!disposed && !receivedLiveSummary) setUiError("INITIAL DATA UNAVAILABLE");
      }
    };

    void initialize();

    return () => {
      disposed = true;
      unlisten?.();
      refreshPendingRef.current = false;
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };
  }, [finishRefresh]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (event.key === "Escape" && tools) {
        toggle(false);
        clock.current?.focus();
        return;
      }
      if (event.key === "Escape" && launchMode !== "normal") {
        event.preventDefault();
        void invoke("exit_app").catch(() => {});
        return;
      }
      if (event.key === "F5" && launchMode !== "screensaver") {
        event.preventDefault();
        if (!event.repeat) void refresh();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [launchMode, refresh, tools]);

  // Screensaver mode: exit on any real input after a short arming delay.
  useEffect(() => {
    if (launchMode !== "screensaver") return;

    let armed = false;
    let quitting = false;
    let origin: { x: number; y: number } | null = null;
    const armTimer = window.setTimeout(() => (armed = true), 1200);
    const quit = () => {
      if (!armed || quitting) return;
      quitting = true;
      void invoke("exit_app").catch(() => {
        quitting = false;
      });
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!origin) {
        origin = { x: event.screenX, y: event.screenY };
        return;
      }
      const distance = Math.abs(event.screenX - origin.x) + Math.abs(event.screenY - origin.y);
      if (distance > 8) quit();
    };
    const onAnyInput = (event: Event) => {
      if (!event.defaultPrevented) quit();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerdown", onAnyInput);
    window.addEventListener("touchstart", onAnyInput, { passive: true });
    window.addEventListener("keydown", onAnyInput);
    window.addEventListener("wheel", onAnyInput, { passive: true });

    return () => {
      window.clearTimeout(armTimer);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onAnyInput);
      window.removeEventListener("touchstart", onAnyInput);
      window.removeEventListener("keydown", onAnyInput);
      window.removeEventListener("wheel", onAnyInput);
    };
  }, [launchMode]);

  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const today = localDay(now);
  const date = today.slice(5).replace("-", ".");
  const weekday = now.toLocaleDateString(chinese ? "zh-CN" : "en-US", { weekday: "short" });
  const dateLabel = (
    <span className="day">
      {date} <b>{weekday}</b>
    </span>
  );
  const cards = enabled.map((p) => card(p, summary, t, today));
  const primary = cards.find((c) => c.p === focus);
  const panel = (c: typeof primary, index = 0) =>
    c && (
      <Panel
        key={c.p}
        {...{ c, t, now, events, grid, index }}
        count={cards.length}
        active={c === primary && !grid}
        onClick={() => (grid || c !== primary ? activate(c.p) : show("details"))}
        open={() => openRadar(c.p)}
      />
    );
  const prefs: Preferences = {
    windowMode: launchMode === "fullscreen" ? "fullscreen" : "normal",
    lowPowerMode,
    deepseekKeySaved,
    enabledProviders: summary.enabledProviders,
  };
  return (
    <div
      id="app"
      className={[grid ? "spread" : "focus", lowPowerMode ? "still" : "", hidden || modal ? "paused" : ""].join(
        " ",
      )}
      data-n={cards.length}
    >
      <footer>
        <div className="corner" ref={corner}>
          {screensaver ? (
            <>
              {dateLabel}
              <time>{time}</time>
            </>
          ) : (
            <button
              id="clock"
              ref={clock}
              aria-expanded={tools}
              title={t("视图、重置雷达和设置", "View, Reset Radar and settings")}
              aria-label={date + " " + weekday + " " + time + " · " + t("看板菜单", "Dashboard menu")}
              onClick={() => toggle(!tools)}
            >
              {dateLabel}
              <time>{time}</time>
              <Ellipsis aria-hidden="true" />
            </button>
          )}
          {tools && !screensaver && (
            <nav
              aria-label={t("看板菜单", "Dashboard menu")}
              onClick={() => {
                toggle(false);
                clock.current?.focus();
              }}
            >
              <button id="view" onClick={() => setView(grid ? "focus" : "grid")}>
                {grid ? <Columns2 /> : <LayoutGrid />}
                {grid ? t("聚焦", "Focus") : t("总览", "Overview")}
              </button>
              <button
                id="radar"
                className={next ? "live" : ""}
                onClick={() => openRadar(next?.provider ?? focus ?? "codex")}
              >
                <RadarIcon />
                {t("重置雷达", "Reset Radar")}
              </button>
              <button id="gear" disabled={!ready} onClick={() => show("settings")}>
                <Gear />
                {t("设置", "Settings")}
              </button>
            </nav>
          )}
        </div>
        {news && !screensaver && (
          <News
            key={chinese ? "zh" : "en"}
            {...{ now, chinese, t, primary, lowPowerMode }}
            reading={modal === "news"}
            blocked={hidden || !!modal || tools || !!uiError}
            open={(on) => show(on ? "news" : null)}
          />
        )}
      </footer>
      <main aria-busy={isRefreshing}>
        {judgeDemo && <span className="demo-note">SYNTHETIC DEMO · OFFLINE</span>}
        {!cards.length ? (
          <div className="empty">{t("请在设置中选择服务", "Select services in Settings")}</div>
        ) : grid ? (
          cards.map(panel)
        ) : (
          <>
            {panel(primary)}
            {cards.length > 1 && (
              <aside style={{ gridTemplateRows: "repeat(" + (cards.length - 1) + ",minmax(0,1fr))" }}>
                {cards.filter((c) => c !== primary).map(panel)}
              </aside>
            )}
          </>
        )}
      </main>
      {uiError && (
        <div role="alert" className="fault">
          {uiError}
        </div>
      )}
      {modal && modal !== "news" && !screensaver && (
        <Modal
          close={() => show(null)}
          busy={saving}
          title={
            modal === "radar" ? (
              <>
                RESET <i>RADAR</i>
              </>
            ) : modal === "settings" ? (
              t("设置", "Settings")
            ) : (
              primary?.name
            )
          }
        >
          {modal === "radar" ? (
            <Radar {...{ t, events, now }} start={radarStart} />
          ) : modal === "settings" ? (
            <Settings
              {...{ t, prefs, language, news, judgeDemo, saving, setSaving, refresh, isRefreshing, summary }}
              saved={(result, lang, ticker) => {
                setNews(ticker);
                remember("news", ticker ? "on" : "off");
                setSummary((prev) => ({ ...prev, enabledProviders: result.enabledProviders }));
                setLowPowerMode(result.lowPowerMode);
                setLaunchMode(result.windowMode);
                setDeepseekKeySaved(result.deepseekKeySaved);
                remember("language", lang);
                setLanguage(lang);
                show(null);
              }}
            />
          ) : (
            primary && <Details c={primary} t={t} now={now} busy={isRefreshing} retry={() => refresh(primary.p)} />
          )}
        </Modal>
      )}
    </div>
  );
}
