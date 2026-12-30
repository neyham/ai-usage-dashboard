import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { pickHost, type Card, type Labels } from "./cards";
import "./news.css";

type Story = { id: string; title: string; body: string; at: string; source: string };
type Props = {
  now: Date;
  chinese: boolean;
  t: Labels;
  primary?: Card;
  reading: boolean;
  blocked: boolean;
  lowPowerMode: boolean;
  open: (value: boolean) => void;
};
const stamp = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
function NewsMark() {
  return (
    <span className="newsMark" role="img" aria-label="AI News">
      <svg viewBox="0 0 104 24" aria-hidden="true">
        <g transform="translate(5 1) skewX(-12)">
          <path fill="var(--mark)" d="M0 0H32V22H0Z" />
          <path
            fill="var(--ink)"
            fillRule="evenodd"
            d="M3 19 8 3H16L20 19H14L13.4 16H9.2L8.5 19ZM10 12.5H12.8L11.6 6.2ZM21 3H27V19H21Z"
          />
          <path
            fill="currentColor"
            d="M35 22V0H41L46 11V0H51V22H45L40 11V22ZM53 0H66V5H59V8.6H65V13H59V17H66V22H53ZM67 0H72.6L73.8 13L75.6 0H80.2L82 13L83.3 0H88.5L85.2 22H79.2L77.8 11.4L76.2 22H70.5ZM90 0H99V5H92.6V8H96L99 11V19L96 22H87V17H93.6V14H90L87.5 11V3Z"
          />
        </g>
      </svg>
    </span>
  );
}
const two = (v: number) => String(v).padStart(2, "0");

export function News({ now, chinese, t, primary, reading, blocked, lowPowerMode, open }: Props) {
  const [stories, setStories] = useState<Story[]>([]);
  const [index, go] = useState(0);
  const [host, setHost] = useState<ReturnType<typeof pickHost>>();
  const changeHost = () => setHost(pickHost(primary?.imageKey, host?.id));
  const [paused, pause] = useState(false);
  const [hover, hold] = useState(false);
  const [focused, focus] = useState(false);
  const [reduced, reduce] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const current = stories[index];
  const [first, setFirst] = useState(0);
  const [width, measure] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const slide = useRef<Animation | null>(null);
  const stopped = blocked || reading || hover || focused || paused;
  const moving = !reduced && stories.length > 1;
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => reduce(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (busy.current) return;
      try {
        const rows = await invoke<Story[]>("get_news", { chinese });
        if (alive && !busy.current && Array.isArray(rows)) {
          setStories(rows);
          setFirst(0);
          go(0);
        }
      } catch {
        /* News is independent from usage and login. */
      }
    };
    void load();
    const interval = setInterval(load, 30 * 60000);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [chinese]);
  // Move just one headline at a time. Recycle the leading item offscreen
  // so even a full feed only needs a short composited strip.
  useLayoutEffect(() => {
    const lead = track.current?.firstElementChild;
    if (!moving || !lead) return;
    const resize = () => measure(lead.getBoundingClientRect().width);
    const observer = new ResizeObserver(resize);
    observer.observe(lead);
    resize();
    return () => observer.disconnect();
  }, [moving, first, stories]);
  useLayoutEffect(() => {
    const el = track.current;
    if (!moving || !el || !width) return;
    const motion = el.animate(
      [{ transform: "translateX(0)" }, { transform: `translateX(-${width}px)` }],
      { duration: (width * 1000) / (lowPowerMode ? 34 : 42), fill: "forwards" },
    );
    slide.current = motion;
    motion.onfinish = () => setFirst((i) => (i + 1) % stories.length);
    return () => {
      motion.onfinish = null;
      motion.cancel();
      slide.current = null;
    };
  }, [first, moving, lowPowerMode, stories, width]);
  useLayoutEffect(() => {
    if (stopped) slide.current?.pause();
    else slide.current?.play();
  }, [stopped, first, moving, lowPowerMode, stories, width]);
  useEffect(() => {
    if (!reading) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [reading]);
  function read(on: boolean) {
    if (on) changeHost();
    busy.current = on;
    if (!on) hold(false);
    open(on);
  }
  const turn = (offset: number) => {
    if (stories.length < 2) return;
    if (reading) changeHost();
    go((i) => (i + offset + stories.length) % stories.length);
  };
  const ageText = (story: Story) => {
    const age = Math.max(0, Math.floor((now.getTime() - Date.parse(story.at)) / 60000));
    if (age < 1) return t("刚刚", "Now");
    if (age < 60) return age + t(" 分钟前", "m ago");
    return Math.floor(age / 60) + t(" 小时前", "h ago");
  };
  const when = current && new Date(current.at);
  return (
    <>
      <div className="wire" style={{ "--mark": primary?.color ?? "var(--gold)" } as CSSProperties}>
        {current && (
          <>
            <NewsMark />
            <div
              className="newsWindow"
              onPointerEnter={(e) => hold(e.pointerType === "mouse")}
              onPointerLeave={() => hold(false)}
              onFocus={(e) => focus(e.target.matches(":focus-visible"))}
              onBlur={() => focus(false)}
            >
              <div className={moving ? "newsTrack" : "newsTrack static"} ref={track}>
                {Array.from({ length: moving ? 9 : 1 }, (_, offset) => {
                  const position = (first + offset) % stories.length;
                  const story = stories[position];
                  return (
                    <button
                      className="headline"
                      key={offset}
                      tabIndex={offset === 0 ? 0 : -1}
                      aria-haspopup="dialog"
                      onClick={() => {
                        go(position);
                        read(true);
                      }}
                    >
                      <small>{ageText(story)}</small>
                      <span className="storyName">{story.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {stories.length > 1 &&
              (reduced ? (
                <button
                  className="pause"
                  aria-label={t("下一条", "Next headline")}
                  onClick={() => setFirst((i) => (i + 1) % stories.length)}
                >
                  <ChevronRight />
                </button>
              ) : (
                <button
                  className="pause"
                  aria-label={paused ? t("继续轮播", "Resume headlines") : t("暂停轮播", "Pause headlines")}
                  onClick={() => pause(!paused)}
                >
                  {paused ? <Play /> : <Pause />}
                </button>
              ))}
          </>
        )}
      </div>
      {reading && current && (
        <dialog
          ref={dialog}
          className="briefing"
          style={{ "--mark": host?.color ?? "var(--gold)" } as CSSProperties}
          aria-labelledby="story-title"
          onCancel={(e) => {
            e.preventDefault();
            read(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) read(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              turn(e.key === "ArrowLeft" ? -1 : 1);
            }
          }}
        >
          {host && (
            <div className="reporter" data-host={host.id} aria-hidden="true">
              <img src={host.image} alt="" />
              <span>{host.name}</span>
            </div>
          )}
          <div className="bubble">
            <div className="newsHead">
              <NewsMark />
              <span>AITOP · {t("快讯摘要", "RSS BRIEF")}</span>
              <button className="closeNews" onClick={() => read(false)} aria-label={t("关闭", "Close")}>
                <X />
              </button>
            </div>
            <div className="copy" key={current.id} tabIndex={0} role="region" aria-labelledby="story-title">
              <h2 aria-live="polite" id="story-title">
                {current.title}
              </h2>
              <div className="credit">
                <strong>{current.source || "AITOP"}</strong>
                <time dateTime={current.at}>
                  {when.toLocaleDateString(chinese ? "zh-CN" : "en-US", { month: "short", day: "numeric" })} ·{" "}
                  {stamp(when)}
                </time>
              </div>
              {current.body.split(/\n+/).map((para, i) => (
                <p key={i}>{para}</p>
              ))}
            </div>
            <div className="pager">
              <span>
                {two(index + 1)} <i>/ {two(stories.length)}</i>
              </span>
              {stories.length > 1 && (
                <>
                  <button onClick={() => turn(-1)}>
                    <ChevronLeft />
                    {t("上一条", "Previous")}
                  </button>
                  <button onClick={() => turn(1)}>
                    {t("下一条", "Next")}
                    <ChevronRight />
                  </button>
                </>
              )}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
