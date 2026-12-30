// Test the production bundle. All usage and reset data here are synthetic.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { preview } from "vite";

const output = process.env.UI_ARTIFACT_DIR || join(tmpdir(), "ai-dashboard-encore");
await mkdir(output, { recursive: true });
const ids = ["codex", "deepseek", "grok", "antigravity", "claude", "opencodego", "cursor"];
const base = { status: "NOMINAL", fromCache: false, dataMayBeStale: false };
const weekly = {
  sevenDayPercent: 61,
  fiveHourPercent: 18,
  sevenDayResetLocal: "01-01 21:15",
  fiveHourResetLocal: "12-30 11:45",
};
const services = {
  codex: { ...weekly, plan: "Pro", resetCreditsAvailable: 2, resetCreditsExpireLocal: "01-06 15:10" },
  deepseek: {
    currency: "CNY",
    balance: "17.80",
    observedWeek: 4.2,
    observedToday: 0.64,
    observedDate: "2026-12-30",
  },
  grok: {
    plan: "Super",
    usagePercent: 36,
    periodLabel: "7D",
    usageResetLocal: "01-02 23:00",
    prepaidBalanceCents: 342,
    productUsage: [
      { label: "Chat", percent: 14 },
      { label: "Bot", percent: 10 },
      { label: "Build", percent: 12 },
    ],
  },
  antigravity: {
    ...weekly,
    plan: "AI Pro",
    sevenDayPercent: 21,
    fiveHourPercent: 27,
    claudeFiveHourPercent: 47,
    claudeSevenDayPercent: 22,
    extraGroups: [{ label: "Carbon", fiveHourPercent: 23, sevenDayPercent: 55 }],
  },
  claude: { ...weekly, plan: "Pro", sevenDayPercent: 48, fiveHourPercent: 28, extraUsagePercent: 9 },
  opencodego: {
    rollingPercent: 39,
    weeklyPercent: 53,
    weeklyResetLocal: "01-03 09:15",
    monthlyPercent: 42,
    monthlyResetLocal: "01-15 11:15",
  },
  cursor: {
    plan: "Pro",
    usagePercent: 34,
    includedPercent: 66,
    apiPercent: 32,
    onDemandPercent: 10,
    grokBotPercent: 15,
  },
};
for (const s of Object.values(services)) Object.assign(s, base);
const next = {
  provider: "codex",
  kind: "scheduled",
  at: "2026-12-30T08:00:00Z",
  checked: "2026-12-30T01:00:00Z",
  text: "Example reset scheduled for tomorrow",
  post: "https://x.com/example/status/123",
  source: "https://codex-resets.com/api/resets",
};
const events = [
  next,
  { ...next, kind: "reset", at: "2026-12-29T00:00:00Z" },
  { ...next, kind: "reset", provider: "antigravity", at: "2026-12-28T21:11:06Z" },
];
const enabled = (n) => Object.fromEntries(ids.map((k, i) => [k, i < n]));
const initial = { services, status: "ok", enabledProviders: enabled(6), refreshedAt: "2026-12-30T01:00:00Z" };
function ipc({ initial, events, mode, lowPower }) {
  let cb,
    token = 0;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.test = { emit: (x) => cb({ payload: x }), refreshes: [], saves: [], exits: 0 };
  window.__TAURI_INTERNALS__ = {
    transformCallback(fn) {
      cb = fn;
      return ++token;
    },
    unregisterCallback() {},
    async invoke(cmd, args = {}) {
      const t = window.test;
      switch (cmd) {
        case "plugin:event|listen":
          return 1;
        case "plugin:event|unlisten":
          return;
        case "get_summary":
          return structuredClone(initial);
        case "launch_mode":
          return mode;
        case "get_news": {
          const zh = args.chinese;
          const lead = zh
            ? "这项实验把每次编程任务的模型消耗和最终合并的代码关联起来，帮助团队回答一个直观的问题。完成同一件事，哪种工作方式花得更少？"
            : "This experiment links the cost of an agent run to the change that eventually shipped. Teams can compare the same task across workflows.";
          return [
            {
              id: "one",
              at: "2026-12-30T00:54:00Z",
              source: "Studio Lab",
              title: zh
                ? "从模型用量到代码合并，开发团队开始追踪每次 PR 的成本"
                : "Teams compare the cost of coding agents per merged pull request",
              body:
                lead +
                "\n\n" +
                (zh
                  ? "打开一条合并请求，就能看到它经历了几轮修改、用了哪些模型，以及哪些步骤消耗最多。即使最后只改了一行代码，前面失败的尝试也计入总成本。\n\n团队还可以按模型对比耗时和通过率，判断哪些任务值得交给更强的模型。"
                  : "The report follows changes from the first prompt through tests and reviews. A single line of code can take several attempts, so the total includes retries.\n\nThe same view compares completion time and the percentage of changes that made it through review."),
            },
            {
              id: "two",
              at: "2026-12-29T23:23:00Z",
              source: "Example News",
              title: zh ? "长文档推理如何减少重复读取？开发者实测三种缓存策略" : "Developers compare three ways to cache long documents",
              body: (lead + "\n\n").repeat(14),
            },
            {
              id: "three",
              at: "2026-12-29T22:50:00Z",
              source: "Studio Lab",
              title: zh ? "本地代码助手的响应速度与内存占用对比" : "Local coding assistants compared on speed and memory",
              body: lead,
            },
          ];
        }
        case "get_reset_radar":
          return events;
        case "low_power_mode":
          return lowPower;
        case "deepseek_key_saved":
        case "judge_demo":
          return false;
        case "refresh_now":
          t.refreshes.push(args.provider);
          return false;
        case "open_reset_source":
          t.link = args.url;
          return;
        case "exit_app":
          t.exits++;
          return;
        case "save_display_settings":
          t.saves.push({ ...args, deepseekApiKey: args.deepseekApiKey?.length });
          if (t.fail) throw Error("Save failed");
          return {
            ...args,
            windowMode: args.windowMode ?? mode,
            enabledProviders: args.enabledProviders ?? initial.enabledProviders,
            deepseekKeySaved: !!args.deepseekApiKey,
            lowPowerMode: !!args.lowPowerMode,
          };
        default:
          throw Error(cmd);
      }
    },
  };
}
const server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
let browser;
const errors = [];
try {
  browser = await chromium.launch({ channel: existsSync(chromium.executablePath()) ? undefined : "chrome" });
  async function open(mode = "normal", locale = "zh-CN", timezoneId = "Asia/Shanghai", lowPower = false) {
    const p = await browser.newPage({
      viewport: { width: 1368, height: 912 },
      deviceScaleFactor: 2,
      locale,
      timezoneId,
    });
    p.setDefaultTimeout(3500);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (!r.url().startsWith("http://127.0.0.1:")) errors.push(r.url());
    });
    const now = new Date("2026-12-30T01:15:00Z");
    await p.clock.setFixedTime(now);
    const sample = structuredClone(initial);
    sample.services.deepseek.observedDate = new Intl.DateTimeFormat("sv-SE", { timeZone: timezoneId }).format(now);
    // The backend formats reset times in the same time zone as the local clock.
    if (timezoneId === "America/Los_Angeles") {
      for (const service of [sample.services.codex, sample.services.claude, sample.services.antigravity])
        service.fiveHourResetLocal = "12-29 19:45";
    }
    await p.addInitScript(ipc, { initial: sample, events, mode, lowPower });
    await p.goto(server.resolvedUrls.local[0]);
    await p.waitForSelector(".hero .bulletin");
    await p.evaluate(() => document.fonts.ready);
    return p;
  }
  const p = await open(),
    click = (s) => p.locator(s).first().click(),
    esc = () => p.keyboard.press("Escape");
  const wait = async () => {
    await p.evaluate(() => Promise.all(Array.from(document.images, (i) => i.decode())));
    await p.waitForTimeout(290);
  };
  const shot = async (name) => {
    await p.mouse.move(1, 1);
    await wait();
    await p.screenshot({ path: join(output, name + ".png") });
  };
  const emit = async (data = initial) => {
    await p.evaluate((x) => window.test.emit(x), data);
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  const choose = (k) => click('[data-provider="' + k + '"] .pick');
  const command = async (id) => {
    await click("#clock");
    await click(id);
    assert.equal(await p.locator("nav").count(), 0);
  };
  const grid = async () => {
    if (await p.locator("#app.focus").count()) await command("#view");
  };
  const focus = async () => {
    if (await p.locator("#app.spread").count()) await command("#view");
  };
  assert.equal(await p.locator("header, nav").count(), 0);
  assert.equal(await p.innerText("time"), "09:15");
  assert.match(await p.innerText("#clock .day"), /12.30/);
  assert.equal(await p.locator("footer img, .wire .day").count(), 0);
  const palette = ["#f58ab8", "#438fff", "#ffb632", "#a076fa", "#ff7545", "#41dfba", "#70cadd"];
  const colorOf = async (selector, css) =>
    p.locator(selector).evaluate((el, name) => getComputedStyle(el).getPropertyValue(name).trim(), css);
  const verifyHostColor = async () => {
    const id = await p.getAttribute(".reporter", "data-host");
    const tone = palette[ids.indexOf(id)];
    assert.equal(await colorOf(".briefing", "--mark"), tone);
    assert.ok(
      await p.locator(".reporter").evaluate((el, hex) => {
        const rgb = hex
          .slice(1)
          .match(/../g)
          .map((n) => parseInt(n, 16))
          .join(", ");
        return (
          getComputedStyle(el, "::before").backgroundColor === "rgb(" + rgb + ")" &&
          getComputedStyle(document.querySelector(".bubble")).boxShadow.includes("rgb(" + rgb + ")")
        );
      }, tone),
    );
  };
  assert.match(await p.innerText(".hero"), /61/);
  const pace = (selector) =>
    p.locator(selector + " .bar .pace").evaluateAll((ticks) => ticks.map((el) => el.style.left));
  const weeklyTicks = ["64%", "50%"]; // 60h of 168h left, and 2.5h of 5h left
  assert.deepEqual(await pace(".hero"), weeklyTicks);
  assert.deepEqual(await pace(".side[data-provider=antigravity]"), ["64%"]);
  assert.deepEqual(await pace(".side[data-provider=opencodego]"), ["43%"]);
  assert.deepEqual(await pace("[data-provider=deepseek]"), []);
  await click(".hero .pick");
  assert.deepEqual(await pace("dialog"), weeklyTicks);
  await esc();
  const newsX = (page) => page.locator(".headline").first().evaluate((el) => el.getBoundingClientRect().x);
  const wire = p.locator(".newsWindow");
  await shot("focus");
  const startX = await newsX(p);
  await p.waitForTimeout(350);
  assert.ok((await newsX(p)) < startX - 5, "Ticker should move left");
  for (const title of [/长文/, /本地代码/, /模型用量/]) {
    await p.locator(".newsTrack").evaluate((el) => el.getAnimations()[0].finish());
    await p.waitForFunction((t) => new RegExp(t).test(document.querySelector(".storyName").textContent), title.source);
  }
  await wire.hover();
  await p.waitForTimeout(100);
  const hoverX = await newsX(p);
  await p.waitForTimeout(200);
  assert.equal(await newsX(p), hoverX);
  await p.locator(".headline").nth(1).click();
  assert.match(await p.innerText("#story-title"), /长文/);
  await p.click(".closeNews");
  await click(".pause");
  assert.equal(await p.getAttribute(".pause", "aria-label"), "继续轮播");
  await p.waitForFunction(() => document.querySelector(".newsTrack").getAnimations()[0]?.playState === "paused");
  await p.evaluate(() => document.querySelector(".newsTrack").getAnimations()[0].ready.then(() => true));
  const pausedX = await newsX(p);
  await p.waitForTimeout(200);
  assert.equal(await newsX(p), pausedX);
  await wire.click({ position: { x: 30, y: 18 } });
  const host = () => p.getAttribute(".reporter", "data-host");
  const firstHost = await host();
  assert.ok(firstHost && firstHost !== "codex");
  await verifyHostColor();
  await shot("news");
  await emit();
  assert.equal(await host(), firstHost);
  assert.match(await p.innerText(".copy"), /合并请求/);
  assert.match(await p.innerText(".credit"), /08:54/);
  assert.equal(await p.locator(".briefing a, .briefing iframe").count(), 0);
  await p.keyboard.press("ArrowRight");
  assert.notEqual(await host(), firstHost);
  assert.notEqual(await host(), "codex");
  assert.ok(await p.locator(".copy").evaluate((el) => el.scrollHeight > el.clientHeight));
  await p.locator(".copy").evaluate((el) => (el.scrollTop = 160));
  await click(".pager button");
  assert.equal(await p.locator(".copy").evaluate((el) => el.scrollTop), 0);
  await esc();
  assert.equal(await p.locator(".briefing").count(), 0);
  await click(".pause");
  await click("#clock");
  await shot("menu");
  const menu = await p.locator("nav").boundingBox();
  const main = await p.locator("main").boundingBox();
  assert.ok(menu.x >= 0 && menu.y >= main.y + main.height - 1, "Menu must clear the cards");
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement.id), "view");
  await esc();
  assert.equal(await p.locator("nav").count(), 0);
  await click("#clock");
  await p.mouse.click(1, 1);
  assert.equal(await p.locator("nav").count(), 0);
  await command("#radar");
  await p.waitForSelector(".radarTabs");
  await esc();
  await click(".bulletin");
  await shot("radar");
  assert.match(await p.innerText("dialog"), /16:00/);
  await click(".source .link");
  assert.equal(await p.evaluate(() => window.test.link), next.post);
  await click(".radarTabs button:nth-child(2)");
  assert.match(await p.innerText(".due"), /05:11/);
  await esc();
  await grid();
  await shot("overview");
  assert.deepEqual(await pace(".spread [data-provider=codex]"), ["64%"]);
  assert.deepEqual(await pace(".spread [data-provider=grok]"), ["49%"]);
  await focus();
  await command("#gear");
  await shot("settings");
  assert.deepEqual(await p.locator(".languages button").allTextContents(), ["跟随系统", "中文", "English"]);
  await click('[data-lang="en"]');
  await click("#refresh");
  assert.equal(await p.locator(".switches input").count(), 7);
  await click("[name=cursor]");
  await click("[name=news]");
  await click("[name=motion]");
  await click("[name=fullscreen]");
  await p.fill("[type=password]", "synthetic-test");
  await p.evaluate(() => (window.test.fail = true));
  await click("[type=submit]");
  await p.waitForSelector("dialog [role=alert]");
  await p.evaluate(() => (window.test.fail = false));
  await click("[type=submit]");
  await p.waitForSelector('#app.still[data-n="7"]');
  assert.equal(await p.locator(".wire").count(), 0);
  assert.equal(await p.getAttribute("html", "lang"), "en");
  assert.match(await p.innerText("#clock .day"), /12.30/);
  const save = await p.evaluate(() => window.test.saves.at(-1));
  assert.equal(save.deepseekApiKey, 14);
  assert.equal(save.windowMode, "fullscreen");
  assert.equal(save.enabledProviders.cursor, true);
  await command("#gear");
  assert.equal(await p.getAttribute('[data-lang="en"]', "aria-pressed"), "true");
  await shot("settings-en");
  await click('[data-lang="zh"]');
  await click("[name=clear]");
  await click("[name=news]");
  await click("[name=motion]");
  await click("[name=fullscreen]");
  await click("[type=submit]");
  assert.equal(await p.evaluate(() => window.test.saves.at(-1).clearDeepseekApiKey), true);
  await choose("grok");
  const over = structuredClone(initial);
  over.services.grok.usagePercent = 100;
  await emit(over);
  await shot("alert");
  await wire.click({ position: { x: 30, y: 18 } });
  await shot("news-alert");
  assert.notEqual(await host(), "grok");
  assert.doesNotMatch(await p.getAttribute(".reporter img", "src"), /-upset/);
  await p.mouse.click(8, 8);
  assert.equal(await p.locator(".briefing").count(), 0);
  assert.match(await p.getAttribute(".lead", "src"), /grok-upset/);
  const all = { ...initial, enabledProviders: enabled(7) };
  await emit(all);
  await choose("cursor");
  await shot("cursor");
  for (const [k, expected] of Object.entries({
    cursor: ["Total", "API", "Grok Bot"],
    codex: ["7D", "5H", "× 2"],
    antigravity: ["Gemini", "Claude·GPT", "Carbon"],
    grok: ["Chat", "Bot", "Build", "$3.42"],
    claude: ["7D", "5H", "9%"],
    deepseek: ["4.20", "0.64"],
    opencodego: ["7D", "5H", "Month"],
  })) {
    if ((await p.getAttribute(".hero", "data-provider")) !== k) await choose(k);
    if (k === "opencodego") assert.deepEqual(await pace(".hero"), ["43%", "48%"]);
    if (k === "cursor") assert.deepEqual(await pace(".hero"), []);
    if (process.env.CHECK_ALL) await shot("provider-" + k);
    const tone = palette[ids.indexOf(k)];
    assert.equal(await colorOf(".wire", "--mark"), tone);
    assert.equal(
      await colorOf(".hero .poster", "background-color"),
      "rgb(" +
        tone
          .slice(1)
          .match(/../g)
          .map((n) => parseInt(n, 16))
          .join(", ") +
        ")",
    );
    await wire.click({ position: { x: 30, y: 18 } });
    const excluded = k === "cursor" ? "grok" : k;
    assert.notEqual(await host(), excluded);
    // A page turn must skip both the focused illustration and the previous host.
    await verifyHostColor();
    const previously = await host();
    await p.keyboard.press("ArrowRight");
    assert.ok(![excluded, previously].includes(await host()));
    await verifyHostColor();
    await p.keyboard.press("ArrowLeft");
    assert.notEqual(await host(), excluded);
    await esc();
    await click(".hero .pick");
    for (const text of expected) assert.ok((await p.innerText("dialog")).includes(text), k + " " + text);
    await click(".confirm");
    await esc();
    const alert = structuredClone(all);
    alert.services[k].status = "API ERROR";
    alert.services[k].fromCache = true;
    if (k === "opencodego") await shot("opencode");
    await emit(alert);
    assert.match(await p.getAttribute(".lead", "src"), /-upset/);
    await emit(all);
    const exhausted = structuredClone(all);
    if (k === "deepseek") exhausted.services[k].balance = "0.00";
    else
      exhausted.services[k][
        { opencodego: "monthlyPercent", grok: "usagePercent", cursor: "apiPercent" }[k] || "fiveHourPercent"
      ] = 100;
    await emit(exhausted);
    if (k === "codex") assert.deepEqual(await pace(".hero"), ["50%", "64%"]);
    assert.match(await p.getAttribute(".lead", "src"), /-upset/);
    if (k !== "deepseek") assert.match(await p.innerText(".hero .figure"), /100/);
    await emit(all);
  }
  assert.deepEqual(await p.evaluate(() => window.test.refreshes), [
    null,
    "cursor",
    "codex",
    "antigravity",
    "grok",
    "claude",
    "deepseek",
    "opencodego",
  ]);
  const invalid = structuredClone(all);
  for (const [id, status] of Object.entries({
    codex: "LOGIN REQUIRED",
    grok: "API ERROR",
    antigravity: "AWAITING DATA",
  }))
    invalid.services[id] = { ...base, status };
  await emit(invalid);
  await grid();
  await shot("seven");
  for (const k of ["codex", "grok", "antigravity"])
    assert.equal(await p.innerText("[data-provider=" + k + "] .figure"), "—");
  const folded = structuredClone(all);
  folded.services.grok.unified = true;
  await emit(folded);
  assert.equal(await p.locator("[data-provider=cursor]").count(), 0);
  await emit({ ...initial, enabledProviders: enabled(1) });
  await wire.click({ position: { x: 30, y: 18 } });
  assert.notEqual(await host(), "codex");
  await esc();
  await emit({ ...initial, enabledProviders: enabled(0) });
  await p.waitForSelector(".empty");
  await emit(initial);
  await choose("codex");
  await p.emulateMedia({ reducedMotion: "reduce" });
  await p.waitForSelector(".newsTrack.static");
  const before = await p.innerText(".storyName");
  await p.click(".pause");
  assert.notEqual(await p.innerText(".storyName"), before);
  const issues = new Set();
  for (const [width, height] of [
    [1368, 912],
    [1280, 800],
    [960, 540],
    [640, 540],
    [912, 1368],
    [684, 912],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height });
    for (const n of [1, 2, 3, 4, 5, 6, 7]) {
      await emit({ ...initial, enabledProviders: enabled(n) });
      for (const fn of [focus, grid]) {
        await fn();
        assert.equal(await p.locator("article").count(), n);
        if (process.env.CHECK_ALL && n === 4 && width === 1368) await shot("four-" + fn.name);
        if (process.env.CHECK_ALL && n === 7 && [640, 912].includes(width))
          await shot("layout-" + width + "-" + fn.name);
        const failures = await p.evaluate(() => {
          const bad = [],
            rect = (e) => e.getBoundingClientRect();
          for (const line of document.querySelectorAll("article .bar .pace")) {
            // The angled poster makes the bar's screen bounding box much taller than the track.
            const bar = line.parentElement;
            const track = rect(bar);
            const tick = rect(line);
            if (
              line.offsetWidth !== 2 ||
              line.offsetHeight !== bar.offsetHeight + 4 ||
              tick.left < track.left - 1 ||
              tick.right > track.right + 1
            )
              bad.push("misplaced pace marker");
          }
          for (const el of document.querySelectorAll(
            "article,#clock,.headline,.pick,.figure,.score,.bulletin,.meta,.footinfo,.status,.heading h2",
          )) {
            const r = rect(el);
            if (
              !r.width ||
              !r.height ||
              r.left < -2 ||
              r.top < -2 ||
              r.right > innerWidth + 2 ||
              r.bottom > innerHeight + 2 ||
              (el.scrollWidth > el.clientWidth + 3 && el.matches(".meta,.footinfo,.bulletin"))
            )
              bad.push(el.className + " " + (el.closest("article")?.dataset.provider ?? ""));
          }
          if (rect(document.querySelector("main")).bottom > rect(document.querySelector("#clock")).top + 1)
            bad.push("clock over data");
          const wire = rect(document.querySelector(".wire"));
          if (
            Math.abs(rect(document.querySelector(".wire .newsMark")).left - wire.left) > 1 ||
            rect(document.querySelector("#clock .day")).right > rect(document.querySelector("#clock time")).left
          )
            bad.push("news logo or clock alignment");
          if (
            wire.top < rect(document.querySelector("main")).bottom - 1 ||
            wire.right > rect(document.querySelector("#clock")).left + 1
          )
            bad.push("ticker overlaps controls or data");
          for (const card of document.querySelectorAll("article")) {
            const r = (s) => card.querySelector(s)?.getBoundingClientRect();
            const thumb = card.querySelector(".avatar img");
            if (thumb) {
              const frame = rect(card),
                img = rect(thumb);
              const center = (img.left + img.width / 2 - frame.left) / frame.width;
              if (center < 0.125 || center > 0.29) bad.push("clipped portrait " + card.dataset.provider);
            }
            const lead = card.querySelector(".lead");
            if (lead) {
              const center = rect(lead),
                box = rect(card);
              if (
                Math.abs((center.x + center.width / 2 - box.x) / box.width - 0.56) > 0.04 ||
                Math.abs((center.y + center.height / 2 - box.y) / box.height - 0.45) > 0.05
              )
                bad.push("cutout off center");
            }
            for (const [x, y] of [
              [".sidename", ".score"],
              [".figure", ".bulletin"],
              [".heading h2", ".bulletin"],
              [".meta", ".bulletin"],
              [".figure", ".status"],
              [".figure", ".stats"],
            ]) {
              const a = r(x),
                b = r(y);
              // Compare the strips along their normal, not the axis-aligned boxes of tilted text.
              if (a && b && card.querySelector(".poster") && (y === ".status" || x === ".heading h2")) {
                const angle = ((y === ".status" ? 4 : 7) * Math.PI) / 180;
                const dy = (a.top + a.bottom - (b.top + b.bottom)) / 2;
                const dx = (a.left + a.right - (b.left + b.right)) / 2;
                if (
                  Math.abs(dy * Math.cos(angle) + dx * Math.sin(angle)) <
                  (card.querySelector(x).offsetHeight + card.querySelector(y).offsetHeight) / 2 - 1
                )
                  bad.push("tilted overlap " + x);
                continue;
              }
              if (
                a &&
                b &&
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4
              )
                bad.push(card.dataset.provider + " " + x + " / " + y);
            }
          }
          return bad;
        });
        for (const item of failures) issues.add([width, n, fn.name, item].join(" "));
      }
    }
  }
  await p.close();
  const en = await open("normal", "en-US", "America/Los_Angeles", true);
  assert.equal(await en.textContent("time"), "17:15");
  assert.match(await en.innerText("#clock .day"), /12.29/);
  assert.match(await en.textContent(".bulletin"), /Tomorrow 00:00/);
  await en.waitForTimeout(300);
  await en.evaluate(() => Promise.all(Array.from(document.images, (i) => i.decode())));
  await en.screenshot({ path: join(output, "focus-en.png") });
  await en.waitForSelector("#app.still .newsTrack");
  assert.equal(await en.locator(".hero .bar .pace").count(), 2, "Tick marks in low-power mode");
  const lowX = await newsX(en);
  await en.waitForTimeout(400);
  assert.ok((await newsX(en)) < lowX - 5, "Low power mode must still scroll news");
  await en.locator(".newsWindow").click({ position: { x: 50, y: 18 } });
  assert.match(await en.innerText(".copy"), /coding agents/);
  assert.match(await en.innerText(".credit"), /16:54/);
  await en.waitForTimeout(320);
  await en.screenshot({ path: join(output, "news-en.png") });
  await en.setViewportSize({ width: 640, height: 540 });
  await en.click(".pager button:last-child");
  await en.mouse.move(2, 2);
  await en.screenshot({ path: join(output, "news-small.png") });
  await en.locator(".copy").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await en.click(".pager button:first-of-type");
  assert.equal(await en.locator(".copy").evaluate((el) => el.scrollTop), 0);
  await en.click(".closeNews");
  await en.click("#clock");
  assert.ok((await en.locator("nav").boundingBox()).x >= 0);
  await en.clock.setFixedTime(new Date("2026-12-30T08:00:01Z"));
  await en.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await en.waitForFunction(() => document.querySelectorAll(".hero .bar .pace").length === 1);
  await en.reload();
  await en.waitForSelector(".lead");
  assert.equal(await en.locator(".bulletin").count(), 0);
  await en.close();
  const saver = await open("screensaver");
  assert.equal(await saver.locator("#clock, nav").count(), 0);
  assert.equal(await saver.innerText("time"), "09:15");
  await saver.waitForTimeout(1300);
  await saver.keyboard.press("Enter");
  assert.equal(await saver.evaluate(() => window.test.exits), 1);
  await saver.close();
  assert.deepEqual(errors, []);
  if (issues.size) throw Error([...issues].join("\n"));
  console.log(
    "Passed 98 layouts, 7 provider details, errors, refresh, settings, screensaver, motion, pace markers, radar and bilingual RSS reading. " +
      output,
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
