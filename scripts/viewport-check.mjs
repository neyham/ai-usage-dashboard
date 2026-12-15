import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.UI_TEST_PORT ?? 1432);
const baseUrl = `http://127.0.0.1:${port}`;
const artifactDir =
  process.env.UI_ARTIFACT_DIR ?? join(tmpdir(), "ai-usage-dashboard-surface-results");
const readmeAssetDir =
  process.env.UPDATE_README_ASSETS === "1"
    ? join(root, "docs", "assets")
    : join(artifactDir, "readme-assets");

const viewports = [
  { name: "default", width: 1600, height: 900 },
  { name: "surface-200-landscape", width: 1368, height: 912 },
  { name: "compact", width: 960, height: 540 },
  { name: "minimum", width: 640, height: 540 },
  { name: "surface-200-portrait", width: 912, height: 1368 },
  { name: "surface-snap-half", width: 684, height: 912 },
  { name: "surface-150-landscape", width: 1824, height: 1216 },
];

const baseSummary = {
  refreshedAt: "2026-07-10T04:30:00Z",
  status: "ok",
  enabledProviders: {
    codex: true,
    claude: true,
    deepseek: true,
    grok: true,
    cursor: false,
    antigravity: false,
  },
  services: {
    codex: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      plan: "pro",
      fiveHourPercent: 18,
      sevenDayPercent: 61,
      fiveHourResetLocal: "07-29 12:30",
      sevenDayResetLocal: "07-29 01:02",
      resetCreditsAvailable: 3,
      resetCreditsExpireLocal: "08-15 12:00",
    },
    claude: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      fiveHourPercent: 42,
      sevenDayPercent: 73,
      fiveHourResetLocal: "07-10 18:30",
      sevenDayResetLocal: "07-15 11:00",
    },
    deepseek: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      currency: "CNY",
      balance: "17.80",
    },
    grok: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      plan: "SuperGrok Heavy",
      usagePercent: 36,
      periodLabel: "7D",
      periodCaption: "WEEKLY WINDOW",
      usageResetLocal: "08-11 08:00",
      monthlyPercent: 28,
      monthlyResetLocal: "09-01 08:00",
      resetCreditsAvailable: 1,
      resetCreditsExpireLocal: "09-13 00:00",
    },
    cursor: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      plan: "Ultra",
      usagePercent: 8,
      usageResetLocal: "08-13 09:13",
      includedPercent: 24,
      apiPercent: 41,
      grokBotPercent: 38,
      grokBotResetLocal: "09-01 08:00",
    },
    antigravity: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      plan: "Google AI Pro",
      fiveHourPercent: 27,
      sevenDayPercent: 21,
      fiveHourResetLocal: "08-19 14:20",
      sevenDayResetLocal: "08-20 11:59",
    },
    opencodego: {
      status: "NOMINAL",
      fromCache: false,
      dataMayBeStale: false,
      rollingPercent: 34,
      weeklyPercent: 58,
      monthlyPercent: 41,
      rollingResetLocal: "07-29 23:20",
      weeklyResetLocal: "08-03 08:00",
      monthlyResetLocal: "08-14 21:32",
    },
  },
};

const summaries = {
  normal: baseSummary,
  claude429: {
    ...baseSummary,
    status: "partial",
    services: {
      ...baseSummary.services,
      claude: {
        ...baseSummary.services.claude,
        status: "RATE LIMITED",
        fromCache: true,
        cooldownUntilLocal: "07-10 19:01",
      },
    },
  },
  failures: {
    ...baseSummary,
    status: "partial",
    services: {
      ...baseSummary.services,
      codex: {
        ...baseSummary.services.codex,
        status: "API ERROR",
        fromCache: true,
        dataMayBeStale: true,
      },
      deepseek: {
        ...baseSummary.services.deepseek,
        status: "API ERROR",
        fromCache: true,
        dataMayBeStale: true,
        balance: "12345678901234567890.12345678",
      },
    },
  },
  insufficient: {
    ...baseSummary,
    status: "partial",
    services: {
      ...baseSummary.services,
      deepseek: {
        ...baseSummary.services.deepseek,
        status: "INSUFFICIENT BALANCE",
        balance: "0.00",
      },
    },
  },
};

function startServer() {
  const viteEntry = resolve(root, "node_modules/vite/bin/vite.js");
  const child = spawn(
    process.execPath,
    [viteEntry, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  child.output = () => output;
  return child;
}

async function waitForServer(server) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Vite exited before startup:\n${server.output()}`);
    }
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`Timed out waiting for ${baseUrl}:\n${server.output()}`);
}

async function installTauriMock(
  page,
  summary,
  launchMode = "normal",
  judgeDemo = false,
  initialLowPowerMode = false,
  initialArtSkin = "ip",
) {
  await page.addInitScript(
    ({ initialSummary, mode: initialMode, demo, initialLowPower, initialSkin }) => {
      let currentSummary = structuredClone(initialSummary);
      let mode = initialMode;
      let lowPowerMode = initialLowPower;
      let artSkin = String(initialSkin).trim().toLowerCase() === "ring" ? "ring" : "ip";
      let deepseekKeySaved = false;
      let nextCallbackId = 1;
      let nextEventId = 1;
      const callbacks = new Map();
      const listeners = new Map();
      let refreshPending = false;
      let saveResolver = null;
      const stats = {
        exits: 0,
        refreshes: 0,
        savedSelections: [],
        saveCalls: [],
        deepseekKeySubmissions: 0,
        deepseekKeyLengths: [],
        deferSave: false,
        failNextSave: false,
        failNextSaveWithRollbackFailure: false,
        completeRefresh() {},
        finishSave() {},
      };

      const unregisterListener = (event, eventId) => {
        const eventListeners = listeners.get(event);
        eventListeners?.delete(eventId);
      };

      const emit = (event, payload) => {
        const eventListeners = listeners.get(event);
        if (!eventListeners) return;
        for (const [eventId, callbackId] of eventListeners) {
          callbacks.get(callbackId)?.({ event, id: eventId, payload });
        }
      };

      stats.completeRefresh = () => {
        if (!refreshPending) return;
        refreshPending = false;
        emit("summary", structuredClone(currentSummary));
      };
      stats.finishSave = () => {
        saveResolver?.();
        saveResolver = null;
      };

      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener };
      window.__TAURI_INTERNALS__ = {
        transformCallback(callback, once = false) {
          const id = nextCallbackId++;
          callbacks.set(id, (payload) => {
            callback(payload);
            if (once) callbacks.delete(id);
          });
          return id;
        },
        unregisterCallback(id) {
          callbacks.delete(id);
        },
        async invoke(command, args = {}) {
          if (command === "plugin:event|listen") {
            const eventId = nextEventId++;
            const eventListeners = listeners.get(args.event) ?? new Map();
            eventListeners.set(eventId, args.handler);
            listeners.set(args.event, eventListeners);
            return eventId;
          }
          if (command === "plugin:event|unlisten") {
            unregisterListener(args.event, args.eventId);
            return null;
          }
          if (command === "get_summary") return structuredClone(currentSummary);
          if (command === "launch_mode") return mode;
          if (command === "low_power_mode") return lowPowerMode;
          if (command === "art_skin") return artSkin;
          if (command === "deepseek_key_saved") return deepseekKeySaved;
          if (command === "judge_demo") return demo;
          if (command === "refresh_now") {
            stats.refreshes += 1;
            refreshPending = true;
            return true;
          }
          if (command === "save_display_settings") {
            const safeArgs = structuredClone(args);
            if (safeArgs.deepseekApiKey == null) {
              delete safeArgs.deepseekApiKey;
            } else {
              stats.deepseekKeySubmissions += 1;
              stats.deepseekKeyLengths.push(String(safeArgs.deepseekApiKey).length);
              safeArgs.deepseekApiKey = "[REDACTED]";
            }
            stats.saveCalls.push(safeArgs);
            if (stats.deferSave) {
              await new Promise((resolveSave) => {
                saveResolver = resolveSave;
              });
              stats.deferSave = false;
            }
            if (stats.failNextSave) {
              stats.failNextSave = false;
              if (stats.failNextSaveWithRollbackFailure && args.windowMode != null) {
                mode = String(args.windowMode).toLowerCase();
              }
              stats.failNextSaveWithRollbackFailure = false;
              throw new Error("CONFIG SAVE FAILED");
            }
            if (args.enabledProviders != null) {
              currentSummary = {
                ...currentSummary,
                enabledProviders: structuredClone(args.enabledProviders),
              };
              stats.savedSelections.push(structuredClone(args.enabledProviders));
              emit("summary", structuredClone(currentSummary));
            }
            if (args.windowMode != null) {
              const requested = String(args.windowMode).toLowerCase();
              if (requested !== "fullscreen" && requested !== "normal") {
                throw new Error("INVALID WINDOW MODE");
              }
              mode = requested;
            }
            if (args.lowPowerMode != null) {
              lowPowerMode = Boolean(args.lowPowerMode);
            }
            if (args.artSkin != null) {
              artSkin = String(args.artSkin).trim().toLowerCase() === "ring" ? "ring" : "ip";
            }
            if (args.clearDeepseekApiKey) {
              if (args.deepseekApiKey != null) {
                throw new Error("DEEPSEEK KEY CANNOT BE REPLACED AND CLEARED");
              }
              deepseekKeySaved = false;
            } else if (args.deepseekApiKey) {
              deepseekKeySaved = true;
            }
            return {
              enabledProviders: structuredClone(currentSummary.enabledProviders),
              windowMode: mode,
              lowPowerMode,
              artSkin,
              deepseekKeySaved,
            };
          }
          if (command === "exit_app") {
            stats.exits += 1;
            return null;
          }
          throw new Error(`Unexpected Tauri command: ${command}`);
        },
      };
      stats.setSummary = (next) => {
        currentSummary = structuredClone(next);
        emit("summary", structuredClone(currentSummary));
      };
      window.__DASHBOARD_TEST__ = stats;
    },
    {
      initialSummary: summary,
      mode: launchMode,
      demo: judgeDemo,
      initialLowPower: initialLowPowerMode,
      initialSkin: initialArtSkin,
    },
  );
}

async function legendWindows(page, panelSelector) {
  const bars = page.locator(`${panelSelector} .ip-bar`);
  if ((await bars.count()) > 0) {
    return bars.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-window")).filter(Boolean),
    );
  }
  return page
    .locator(`${panelSelector} .gauge-legend-item`)
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-window")).filter(Boolean));
}

async function inspectLayout(page, viewport, { expectHiddenCursor = false } = {}) {
  return page.evaluate(({ width, height, expectHiddenCursor }) => {
    const issues = [];
    const root = document.documentElement;
    const tolerance = 1.5;

    if (root.scrollWidth > root.clientWidth + tolerance) {
      issues.push(`document horizontal overflow: ${root.scrollWidth} > ${root.clientWidth}`);
    }

    const selectors = [
      ".topbar",
      ".sysstrip",
      ".panels",
      ".panel",
      ".panel-head",
      ".panel-body",
      ".panel-status",
      ".chip",
      ".gauge-stage",
      ".balance-number",
      ".telemetry",
      ".tm-refresh",
      ".tm-settings",
    ];
    for (const selector of selectors) {
      for (const [index, element] of [...document.querySelectorAll(selector)].entries()) {
        const style = getComputedStyle(element);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          issues.push(`${selector}[${index}] has no visible size`);
        }
        if (rect.left < -tolerance || rect.right > width + tolerance) {
          issues.push(
            `${selector}[${index}] crosses viewport horizontally: ${rect.left.toFixed(1)}..${rect.right.toFixed(1)}`,
          );
        }
      }
    }

    for (const [index, panel] of [...document.querySelectorAll(".panel")].entries()) {
      const panelRect = panel.getBoundingClientRect();
      for (const selector of [".panel-head", ".panel-body", ".panel-status", ".gauge-stage"]) {
        const child = panel.querySelector(selector);
        if (!child) continue;
        const rect = child.getBoundingClientRect();
        if (
          rect.left < panelRect.left - tolerance ||
          rect.right > panelRect.right + tolerance ||
          rect.top < panelRect.top - tolerance ||
          rect.bottom > panelRect.bottom + tolerance
        ) {
          issues.push(`${selector} escapes panel[${index}]`);
        }
      }

      const count = Number(document.querySelector(".panels")?.getAttribute("data-count") ?? 0);
      const gauge = panel.querySelector(".gauge-stage");
      if (gauge && getComputedStyle(gauge).display !== "none") {
        const gaugeRect = gauge.getBoundingClientRect();
        const diameter = Math.min(gaugeRect.width, gaugeRect.height);
        const minDiameter = height > 650 ? (count >= 5 ? 72 : 96) : 56;
        if (diameter + 0.5 < minDiameter) {
          issues.push(
            `panel[${index}] gauge is ${diameter.toFixed(1)}px, expected >= ${minDiameter}`,
          );
        }
        if (diameter < 120 && gauge.getAttribute("data-rings") !== "1") {
          issues.push(`panel[${index}] compact gauge still has inner ring`);
        }
      }

      const mascot = panel.querySelector(".panel-mascot");
      if (mascot && getComputedStyle(mascot).display !== "none") {
        const mascotRect = mascot.getBoundingClientRect();
        const minMascot = height > 650 ? (count >= 5 ? 48 : 72) : 40;
        if (mascotRect.height + 0.5 < minMascot) {
          issues.push(
            `panel[${index}] mascot is ${mascotRect.height.toFixed(1)}px tall, expected >= ${minMascot}`,
          );
        }
      }

      const readout = panel.querySelector(".gauge-readout");
      const chip = panel.querySelector(".chip");
      if (readout && chip) {
        const peakRect = readout.getBoundingClientRect();
        const chipRect = chip.getBoundingClientRect();
        const overlapW = Math.min(peakRect.right, chipRect.right) - Math.max(peakRect.left, chipRect.left);
        const overlapH = Math.min(peakRect.bottom, chipRect.bottom) - Math.max(peakRect.top, chipRect.top);
        if (overlapW > 2 && overlapH > 2) {
          issues.push(`gauge-readout overlaps chip in panel[${index}]`);
        }
      }

      const balance = panel.querySelector(".balance-number");
      if (balance && getComputedStyle(balance).display !== "none") {
        if (balance.getClientRects().length > 1) {
          issues.push(`balance-number wraps onto multiple lines in panel[${index}]`);
        }
      }
    }

    const refresh = document.querySelector(".tm-refresh");
    const refreshRect = refresh?.getBoundingClientRect();
    if (!refreshRect || refreshRect.height < 44 || refreshRect.width < 44) {
      issues.push(`refresh touch target is ${refreshRect?.width ?? 0}x${refreshRect?.height ?? 0}`);
    }
    const refreshCursor = refresh ? getComputedStyle(refresh).cursor : "";
    if (refresh && expectHiddenCursor && refreshCursor !== "none") {
      issues.push(`fullscreen refresh cursor is ${refreshCursor}`);
    } else if (refresh && !expectHiddenCursor && refreshCursor !== "pointer") {
      issues.push(`normal-mode refresh cursor is ${refreshCursor}`);
    }
    const settings = document.querySelector(".tm-settings");
    const settingsRect = settings?.getBoundingClientRect();
    if (!settingsRect || settingsRect.height < 44 || settingsRect.width < 44) {
      issues.push(`settings touch target is ${settingsRect?.width ?? 0}x${settingsRect?.height ?? 0}`);
    }
    const bodyCursor = getComputedStyle(document.body).cursor;
    const dashboard = document.querySelector(".dashboard");
    const dashboardCursor = dashboard ? getComputedStyle(dashboard).cursor : "";
    if (expectHiddenCursor && dashboardCursor !== "none") {
      issues.push(`fullscreen dashboard cursor is ${dashboardCursor}`);
    } else if (!expectHiddenCursor && bodyCursor === "none") {
      issues.push("normal-mode body cursor is hidden");
    }

    if (width >= 960 && height <= 540 && root.scrollHeight > height + tolerance) {
      issues.push(`minimum viewport scrolls vertically: ${root.scrollHeight} > ${height}`);
    }

    // IP skin floats the clock and the buttons over the top row of cards; they
    // must never cover a card title or plan chip.
    if (dashboard?.getAttribute("data-art") === "ip") {
      const floating = [".topbar", ".telemetry"]
        .map((selector) => [selector, document.querySelector(selector)])
        .filter(([, el]) => el && getComputedStyle(el).position === "absolute");
      for (const row of document.querySelectorAll(".panel-head .panel-title, .panel-head .panel-plan")) {
        if (!row.getClientRects().length) continue;
        const titleRect = row.getBoundingClientRect();
        for (const [selector, el] of floating) {
          const rect = el.getBoundingClientRect();
          const overlaps =
            rect.left < titleRect.right - tolerance &&
            rect.right > titleRect.left + tolerance &&
            rect.top < titleRect.bottom - tolerance &&
            rect.bottom > titleRect.top + tolerance;
          if (overlaps) {
            const panel = row.closest(".panel")?.className ?? "panel";
            issues.push(`${selector} covers the title of ${panel}`);
          }
        }
      }
    }

    return issues;
  }, { ...viewport, expectHiddenCursor });
}

async function assertTwoPanelSide(page) {
  const geometry = await page.locator(".panels").evaluate((el) => {
    const panels = [...el.querySelectorAll(".panel")].map((panel) => {
      const rect = panel.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    return {
      count: el.getAttribute("data-count"),
      columns: getComputedStyle(el).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
      panels,
    };
  });
  assert.equal(geometry.count, "2");
  assert.equal(geometry.columns, 1, "two panels stack as full-width banners");
  assert.equal(geometry.panels.length, 2);
  const [first, second] = geometry.panels;
  assert.ok(Math.abs(first.left - second.left) <= 2, "two panels align horizontally");
  assert.ok(second.top >= first.bottom - 2, "second panel sits below the first");
}

async function assertThreePanelT(page) {
  const geometry = await page.locator(".panels").evaluate((el) => {
    const panels = [...el.querySelectorAll(".panel")].map((panel) => {
      const rect = panel.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
      };
    });
    return {
      count: el.getAttribute("data-count"),
      columns: getComputedStyle(el).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
      rows: getComputedStyle(el).gridTemplateRows.split(/\s+/).filter(Boolean).length,
      panels,
    };
  });
  assert.equal(geometry.count, "3");
  assert.equal(geometry.columns, 2, "three panels use two columns");
  assert.equal(geometry.rows, 2, "three panels use two rows");
  assert.equal(geometry.panels.length, 3);
  const [first, second, third] = [...geometry.panels].sort(
    (a, b) => (Math.abs(a.top - b.top) > 2 ? a.top - b.top : a.left - b.left),
  );
  assert.ok(first.width > second.width + 2, "top panel is the full-width top row");
  assert.ok(second.top >= first.bottom - 2, "second panel sits below the top row");
  assert.ok(Math.abs(second.top - third.top) <= 2, "bottom panels share one row");
  assert.ok(third.left >= second.right - 2, "third panel sits beside the second");
}

async function assertFourPanelGrid(page) {
  const geometry = await page.locator(".panels").evaluate((el) => {
    const panels = [...el.querySelectorAll(".panel")].map((panel) => {
      const rect = panel.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    return {
      count: el.getAttribute("data-count"),
      columns: getComputedStyle(el).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
      rows: getComputedStyle(el).gridTemplateRows.split(/\s+/).filter(Boolean).length,
      panels,
    };
  });
  assert.equal(geometry.count, "4");
  assert.equal(geometry.columns, 2, "four panels use two columns");
  assert.equal(geometry.rows, 2, "four panels use two rows");
  assert.equal(geometry.panels.length, 4);
  const [first, second, third] = geometry.panels;
  assert.ok(Math.abs(first.top - second.top) <= 2, "second panel shares the first row");
  assert.ok(second.left >= first.right - 2, "second panel sits beside the first");
  assert.ok(
    third.top >= Math.max(first.bottom, second.bottom) - 2,
    "third panel is on the second row",
  );
}

async function assertPlanPill(page, panelSelector, text) {
  const plan = page.locator(`${panelSelector} .panel-plan`);
  assert.equal((await plan.textContent())?.trim(), text, `${panelSelector} plan text`);
  const box = await plan.evaluate((el) => ({
    lines: el.getClientRects().length,
    whiteSpace: getComputedStyle(el).whiteSpace,
  }));
  assert.equal(box.whiteSpace, "nowrap", `${panelSelector} plan should not wrap`);
  assert.equal(box.lines, 1, `${panelSelector} plan "${text}" should stay on one line`);
}

async function assertIpTitles(page) {
  const titleStyles = await page.locator(".panel-title").evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      return { color: style.color, shadow: style.textShadow };
    }),
  );
  assert.ok(titleStyles.length >= 1, "expected panel titles");
  assert.ok(
    titleStyles.every(
      ({ color, shadow }) =>
        (color === "rgb(255, 248, 240)" || color === "rgb(18, 18, 18)") && shadow === "none",
    ),
    `IP titles should use crisp solid onField ink without stroke, got ${JSON.stringify(titleStyles)}`,
  );
}

async function checkScenario(browser, stateName, summary, viewport) {
  const context = await browser.newContext({
    viewport,
    hasTouch: true,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await installTauriMock(page, summary);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".panel").first().waitFor();
  await page.evaluate(() => document.fonts.ready);

  const expectedSystem = summary.status === "ok" ? "SYSTEM NOMINAL" : "WARNING";
  await assert.doesNotReject(() =>
    page.locator(".sys-text", { hasText: expectedSystem }).waitFor({ state: "attached" }),
  );

  const issues = await inspectLayout(page, viewport);
  assert.deepEqual(issues, [], `${stateName}/${viewport.name}:\n${issues.join("\n")}`);
  assert.deepEqual(pageErrors, [], `${stateName}/${viewport.name} page errors`);

  const refresh = page.locator(".tm-refresh");
  await refresh.click();
  await assert.doesNotReject(() => refresh.waitFor({ state: "visible" }));
  assert.equal(await refresh.isDisabled(), true, `${stateName}/${viewport.name} refresh busy`);
  await page.evaluate(() => window.__DASHBOARD_TEST__.completeRefresh());
  await assert.doesNotReject(() =>
    page.locator(".tm-refresh:not(:disabled)").waitFor({ timeout: 2_000 }),
  );

  const screenshot = join(artifactDir, `${stateName}-${viewport.name}.png`);
  await page.screenshot({ path: screenshot, fullPage: true });
  await context.close();
}

async function checkKeyboardAndScreensaver(browser) {
  const normalContext = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    hasTouch: true,
  });
  const normalPage = await normalContext.newPage();
  await installTauriMock(normalPage, summaries.normal);
  await normalPage.goto(baseUrl, { waitUntil: "networkidle" });
  await normalPage.locator(".panel").first().waitFor();
  await normalPage.locator(".tm-settings").click();
  await normalPage.locator(".settings-dialog").waitFor();
  await normalPage.keyboard.press("Escape");
  assert.equal(await normalPage.locator(".settings-dialog").count(), 0);
  await normalPage.keyboard.press("Escape");
  assert.equal(await normalPage.evaluate(() => window.__DASHBOARD_TEST__.exits), 0);
  await normalPage.keyboard.press("F5");
  await normalPage.waitForFunction(() => window.__DASHBOARD_TEST__.refreshes === 1);
  await normalContext.close();

  const saverContext = await browser.newContext({
    viewport: { width: 912, height: 1368 },
    hasTouch: true,
  });
  const saverPage = await saverContext.newPage();
  await installTauriMock(saverPage, summaries.normal, "screensaver");
  await saverPage.goto(baseUrl, { waitUntil: "networkidle" });
  await saverPage.waitForTimeout(1_300);
  await saverPage.touchscreen.tap(100, 100);
  await saverPage.waitForFunction(() => window.__DASHBOARD_TEST__.exits === 1);
  assert.equal(
    await saverPage.locator(".dashboard").evaluate((element) => getComputedStyle(element).cursor),
    "none",
  );
  assert.equal(await saverPage.locator(".tm-settings").count(), 0);
  await saverContext.close();
}

async function checkProviderSelection(browser) {
  const context = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    hasTouch: true,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  await installTauriMock(page, summaries.normal);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".panel").first().waitFor();
  assert.equal(await page.locator(".panel").count(), 4);
  await assertFourPanelGrid(page);
  assert.deepEqual(await legendWindows(page, ".panel-grok"), ["7D", "MONTH"]);
  assert.equal(await page.locator(".panel-grok .panel-plan").textContent(), "SUPERGROK HEAVY");

  await page.locator(".tm-settings").click();
  await page.locator(".settings-dialog").waitFor();
  // Grok and Cursor share one X toggle.
  assert.equal(await page.locator(".provider-grid .provider-option").count(), 6);
  assert.equal(await page.locator(".provider-option.provider-grok, .provider-option.provider-cursor").count(), 0);
  assert.equal(await page.locator('.provider-option input[type="checkbox"]:checked').count(), 4);
  assert.equal(await page.locator('.window-mode-option input[value="normal"]').isChecked(), true);
  await page.screenshot({ path: join(artifactDir, "provider-settings.png"), fullPage: true });
  await page.locator(".window-mode-option", { hasText: "FULLSCREEN" }).click();
  await page.locator(".provider-option.provider-claude").click();
  await page.locator(".settings-save").click();
  await page.locator(".settings-dialog").waitFor({ state: "detached" });
  assert.equal(
    await page.locator(".dashboard").evaluate((el) => el.classList.contains("mode-fullscreen")),
    true,
  );
  assert.equal(await page.locator(".panel").count(), 3);
  assert.equal(await page.locator(".panel-claude").count(), 0);
  await assertThreePanelT(page);
  // Return to windowed so later layout checks keep an interactive cursor.
  await page.locator(".tm-settings").click();
  await page.locator(".settings-dialog").waitFor();
  await page.locator(".window-mode-option", { hasText: "WINDOWED" }).click();
  await page.locator(".settings-save").click();
  await page.locator(".settings-dialog").waitFor({ state: "detached" });
  assert.equal(
    await page.locator(".dashboard").evaluate((el) => el.classList.contains("mode-fullscreen")),
    false,
  );
  await assertThreePanelT(page);
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);
  await page.screenshot({ path: join(artifactDir, "provider-selection-three.png"), fullPage: true });

  await page.locator(".tm-settings").click();
  await page.locator(".provider-option.provider-deepseek").click();
  await page.locator(".settings-save").click();
  assert.equal(await page.locator(".panel").count(), 2);
  await assertTwoPanelSide(page);
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);
  await page.screenshot({ path: join(artifactDir, "provider-selection-two.png"), fullPage: true });

  await page.locator(".tm-settings").click();
  await page.locator(".provider-option.provider-codex").click();
  await page.locator(".settings-save").click();
  await page.locator(".panel-grok").waitFor();
  assert.equal(await page.locator(".panel").count(), 1);
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);

  await page.locator(".tm-settings").click();
  await page.locator(".provider-option.provider-x").click();
  await page.locator(".settings-save").click();
  await page.locator(".panels-empty").waitFor();
  assert.equal(await page.locator(".panel").count(), 0);

  await page.locator(".panels-empty button").click();
  await page.locator(".provider-option.provider-codex").click();
  await page.locator(".settings-save").click();
  await page.locator(".panel-codex").waitFor();
  assert.equal(await page.locator(".panel").count(), 1);
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);

  await page.locator(".tm-settings").click();
  await page.locator(".provider-option.provider-claude").click();
  await page.locator(".provider-option.provider-deepseek").click();
  await page.locator(".provider-option.provider-x").click();
  await page.locator(".settings-save").click();
  // An unswitched seat signed in to both keeps separate Grok and Cursor cards.
  assert.equal(await page.locator(".panel").count(), 5);
  await page.locator(".panel-cursor").waitFor();
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);

  const saves = await page.evaluate(() => window.__DASHBOARD_TEST__.savedSelections);
  assert.deepEqual(saves, [
    { codex: true, claude: false, deepseek: true, grok: true, cursor: false, antigravity: false }, // fullscreen + uncheck Claude
    { codex: true, claude: false, deepseek: false, grok: true, cursor: false, antigravity: false },
    { codex: false, claude: false, deepseek: false, grok: true, cursor: false, antigravity: false },
    { codex: false, claude: false, deepseek: false, grok: false, cursor: false, antigravity: false },
    { codex: true, claude: false, deepseek: false, grok: false, cursor: false, antigravity: false },
    { codex: true, claude: true, deepseek: true, grok: true, cursor: true, antigravity: false },
  ]);
  const saveCalls = await page.evaluate(() => window.__DASHBOARD_TEST__.saveCalls);
  assert.deepEqual(saveCalls[0], {
    enabledProviders: { codex: true, claude: false, deepseek: true, grok: true, cursor: false, antigravity: false },
    windowMode: "fullscreen",
  });
  assert.deepEqual(saveCalls[1], { enabledProviders: null, windowMode: "normal" });
  await page.screenshot({ path: join(artifactDir, "provider-selection.png"), fullPage: true });
  await context.close();
}

async function checkFullscreenThreePanelT(browser) {
  const summary = {
    ...baseSummary,
    enabledProviders: {
      ...baseSummary.enabledProviders,
      claude: false,
    },
  };
  const fullscreenViewports = [
    { name: "surface-200", width: 1368, height: 912, deviceScaleFactor: 2 },
    { name: "surface-150", width: 1824, height: 1216, deviceScaleFactor: 1.5 },
    { name: "full-hd", width: 1920, height: 1080, deviceScaleFactor: 1 },
  ];

  for (const viewport of fullscreenViewports) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: viewport.deviceScaleFactor,
      hasTouch: true,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await installTauriMock(page, summary, "fullscreen");
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator(".dashboard.mode-fullscreen").waitFor();
    assert.equal(await page.locator(".panel").count(), 3);
    await assertThreePanelT(page);
    assert.deepEqual(
      await inspectLayout(
        page,
        { width: viewport.width, height: viewport.height },
        { expectHiddenCursor: false },
      ),
      [],
    );
    assert.deepEqual(pageErrors, [], `${viewport.name} fullscreen page errors`);

    if (viewport.name === "surface-200") {
      await page.screenshot({
        path: join(artifactDir, "fullscreen-three-panel-t.png"),
        fullPage: true,
      });
    }
    await context.close();
  }
}

async function checkSettingsTransactions(browser) {
  const cliContext = await browser.newContext({ viewport: { width: 1368, height: 912 } });
  const cliPage = await cliContext.newPage();
  await installTauriMock(cliPage, summaries.normal, "fullscreen");
  await cliPage.goto(baseUrl, { waitUntil: "networkidle" });
  await cliPage.locator(".dashboard.mode-fullscreen").waitFor();
  assert.equal(
    await cliPage.locator(".tm-settings").evaluate((element) => getComputedStyle(element).cursor),
    "pointer",
  );

  await cliPage.locator(".tm-settings").click();
  await cliPage.waitForFunction(() =>
    document.activeElement?.classList.contains("settings-close"),
  );
  await cliPage.keyboard.press("Shift+Tab");
  assert.equal(
    await cliPage.evaluate(() => document.activeElement?.classList.contains("settings-save")),
    true,
  );
  await cliPage.keyboard.press("Tab");
  assert.equal(
    await cliPage.evaluate(() => document.activeElement?.classList.contains("settings-close")),
    true,
  );
  await cliPage.keyboard.press("Escape");
  await cliPage.locator(".settings-dialog").waitFor({ state: "detached" });
  await cliPage.waitForFunction(() =>
    document.activeElement?.classList.contains("tm-settings"),
  );

  // A provider-only save from a CLI fullscreen launch must not persist that
  // process-only override as the window preference.
  await cliPage.locator(".tm-settings").click();
  await cliPage.locator(".provider-option.provider-claude").click();
  await cliPage.locator(".settings-save").click();
  await cliPage.locator(".settings-dialog").waitFor({ state: "detached" });
  const cliSave = await cliPage.evaluate(() => window.__DASHBOARD_TEST__.saveCalls[0]);
  assert.deepEqual(cliSave, {
    enabledProviders: { codex: true, claude: false, deepseek: true, grok: true, cursor: false, antigravity: false },
    windowMode: null,
  });
  assert.equal(await cliPage.locator(".dashboard.mode-fullscreen").count(), 1);

  // Explicitly activating the already-selected effective CLI mode lets the
  // user promote it to the persisted preference without a toggle round-trip.
  await cliPage.locator(".tm-settings").click();
  await cliPage
    .locator('label.window-mode-option:has(input[name="windowMode"][value="fullscreen"])')
    .click();
  await cliPage.locator(".settings-save").click();
  await cliPage.locator(".settings-dialog").waitFor({ state: "detached" });
  const promotedCliSave = await cliPage.evaluate(() => window.__DASHBOARD_TEST__.saveCalls[1]);
  assert.deepEqual(promotedCliSave, {
    enabledProviders: null,
    windowMode: "fullscreen",
  });
  await cliContext.close();

  const failureContext = await browser.newContext({ viewport: { width: 1368, height: 912 } });
  const failurePage = await failureContext.newPage();
  await installTauriMock(failurePage, summaries.normal);
  await failurePage.goto(baseUrl, { waitUntil: "networkidle" });
  await failurePage.locator(".panel").first().waitFor();

  await failurePage.evaluate(() => {
    window.__DASHBOARD_TEST__.deferSave = true;
  });
  await failurePage.locator(".tm-settings").click();
  await failurePage.locator(".provider-option.provider-claude").click();
  await failurePage.locator(".settings-save").click();
  await failurePage.locator(".settings-save", { hasText: "SAVING" }).waitFor();
  await failurePage.keyboard.press("Escape");
  assert.equal(await failurePage.locator(".settings-dialog").count(), 1);
  await failurePage.evaluate(() => window.__DASHBOARD_TEST__.finishSave());
  await failurePage.locator(".settings-dialog").waitFor({ state: "detached" });
  assert.equal(await failurePage.locator(".panel-claude").count(), 0);

  await failurePage.evaluate(() => {
    window.__DASHBOARD_TEST__.failNextSave = true;
  });
  await failurePage.locator(".tm-settings").click();
  await failurePage.locator(".provider-option.provider-claude").click();
  await failurePage.locator(".settings-save").click();
  await failurePage.locator('[role="alert"]', { hasText: "SETTINGS SAVE FAILED" }).waitFor();
  assert.equal(await failurePage.locator(".settings-dialog").count(), 1);
  assert.equal(await failurePage.locator(".panel-claude").count(), 0);
  await failurePage.keyboard.press("Escape");
  await failurePage.locator(".settings-dialog").waitFor({ state: "detached" });

  await failurePage.evaluate(() => {
    window.__DASHBOARD_TEST__.failNextSave = true;
    window.__DASHBOARD_TEST__.failNextSaveWithRollbackFailure = true;
  });
  await failurePage.locator(".tm-settings").click();
  await failurePage
    .locator('label.window-mode-option:has(input[name="windowMode"][value="fullscreen"])')
    .click();
  await failurePage.locator(".settings-save").click();
  await failurePage.locator('[role="alert"]', { hasText: "SETTINGS SAVE FAILED" }).waitFor();
  await failurePage.locator(".dashboard.mode-fullscreen").waitFor();
  assert.equal(await failurePage.locator(".settings-dialog").count(), 1);
  await failurePage.keyboard.press("Escape");
  await failurePage.locator(".settings-dialog").waitFor({ state: "detached" });
  await failurePage.keyboard.press("Escape");
  await failurePage.waitForFunction(() => window.__DASHBOARD_TEST__.exits === 1);
  await failureContext.close();
}

async function checkDeepSeekKeySettings(browser) {
  const context = await browser.newContext({ viewport: { width: 1368, height: 912 } });
  const page = await context.newPage();
  await installTauriMock(page, summaries.normal);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".panel").first().waitFor();

  await page.locator(".tm-settings").click();
  const keyInput = page.locator("#deepseek-api-key");
  assert.equal(await page.locator(".credential-clear").count(), 0, "nothing saved to clear");
  assert.equal(await keyInput.getAttribute("type"), "password");
  assert.equal(await keyInput.getAttribute("autocomplete"), "new-password");
  assert.equal(await keyInput.inputValue(), "");
  await page.locator(".settings-save").click();
  await page.locator(".settings-dialog").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.__DASHBOARD_TEST__.saveCalls.length), 0);

  const fixtureKey = "sk-viewport-fixture";
  await page.locator(".tm-settings").click();
  await page.locator("#deepseek-api-key").fill(fixtureKey);
  await page.locator(".settings-save").click();
  await page.locator(".settings-dialog").waitFor({ state: "detached" });
  assert.deepEqual(
    await page.evaluate(() => ({
      submissions: window.__DASHBOARD_TEST__.deepseekKeySubmissions,
      lengths: window.__DASHBOARD_TEST__.deepseekKeyLengths,
      call: window.__DASHBOARD_TEST__.saveCalls[0],
    })),
    {
      submissions: 1,
      lengths: [fixtureKey.length],
      call: {
        enabledProviders: null,
        windowMode: null,
        deepseekApiKey: "[REDACTED]",
      },
    },
  );
  assert.equal((await page.locator("body").innerText()).includes(fixtureKey), false);

  await page.locator(".tm-settings").click();
  assert.equal(await page.locator("#deepseek-api-key").inputValue(), "");
  await page.keyboard.press("Escape");
  await page.locator(".settings-dialog").waitFor({ state: "detached" });

  // A saved key can be cleared; UNDO restores the field before saving.
  await page.locator(".tm-settings").click();
  const clear = page.locator(".credential-clear");
  await page.locator("#deepseek-api-key").fill("sk-typed-then-cleared");
  await clear.click();
  assert.equal(await clear.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#deepseek-api-key").isDisabled(), true);
  assert.equal(await page.locator("#deepseek-api-key").inputValue(), "");
  await clear.click();
  assert.equal(await page.locator("#deepseek-api-key").isDisabled(), false);
  await clear.click();
  await page
    .locator(".settings-dialog")
    .screenshot({ path: join(artifactDir, "settings-deepseek-clear.png") });
  await page.locator(".settings-save").click();
  await page.locator(".settings-dialog").waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => window.__DASHBOARD_TEST__.saveCalls[1]), {
    enabledProviders: null,
    windowMode: null,
    clearDeepseekApiKey: true,
  });
  assert.equal(await page.evaluate(() => window.__DASHBOARD_TEST__.deepseekKeySubmissions), 1);
  await page.locator(".tm-settings").click();
  assert.equal(await page.locator(".credential-clear").count(), 0, "cleared key has no button");
  await page.keyboard.press("Escape");
  await page.locator(".settings-dialog").waitFor({ state: "detached" });

  await page.evaluate(() => {
    window.__DASHBOARD_TEST__.failNextSave = true;
  });
  await page.locator(".tm-settings").click();
  await page.locator("#deepseek-api-key").fill("sk-retry-fixture");
  await page.locator(".provider-option.provider-claude").click();
  await page.locator(".settings-save").click();
  await page.locator('[role="alert"]', { hasText: "SETTINGS SAVE FAILED" }).waitFor();
  assert.equal(await page.locator(".settings-dialog").count(), 1);
  assert.equal(await page.locator(".panel-claude").count(), 1);
  assert.equal(await page.locator("#deepseek-api-key").inputValue(), "sk-retry-fixture");
  await page.keyboard.press("Escape");
  await page.locator(".settings-dialog").waitFor({ state: "detached" });
  await context.close();
}

async function checkAuthStatusChips(browser) {
  const context = await browser.newContext({ viewport: { width: 1368, height: 912 } });
  const page = await context.newPage();
  const authSummary = {
    ...baseSummary,
    status: "error",
    services: {
      codex: { ...baseSummary.services.codex, status: "LOGIN REQUIRED", fromCache: true },
      claude: { ...baseSummary.services.claude, status: "AUTH EXPIRED", dataMayBeStale: true },
      deepseek: { ...baseSummary.services.deepseek, status: "KEY MISSING", fromCache: true },
      grok: { ...baseSummary.services.grok, status: "CREDENTIAL ERROR", dataMayBeStale: true },
      cursor: { ...baseSummary.services.cursor, status: "SESSION EXPIRED", fromCache: true },
    },
  };
  await installTauriMock(page, authSummary);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".panel").first().waitFor();
  assert.equal(await page.locator(".chip-auth").count(), 4);
  assert.deepEqual(await page.locator(".chip-auth .chip-tag").allTextContents(), [
    "AUTH",
    "AUTH",
    "AUTH",
    "AUTH",
  ]);
  await context.close();

  for (const status of [
    "GROK SESSION EXPIRED",
    "GROK ACCESS UNAVAILABLE",
    "TEAM USAGE UNAVAILABLE",
    "SESSION EXPIRED",
  ]) {
    const grokContext = await browser.newContext({ viewport: { width: 1368, height: 912 } });
    const grokPage = await grokContext.newPage();
    const grokAuthSummary = {
      ...baseSummary,
      status: "error",
      enabledProviders: {
        ...baseSummary.enabledProviders,
        grok: status !== "SESSION EXPIRED",
        cursor: status === "SESSION EXPIRED",
      },
      services: {
        ...baseSummary.services,
        grok: {
          ...baseSummary.services.grok,
          status: status === "SESSION EXPIRED" ? "NOMINAL" : status,
          fromCache: status !== "SESSION EXPIRED",
          dataMayBeStale: status !== "SESSION EXPIRED",
        },
        cursor: {
          ...baseSummary.services.cursor,
          status: status === "SESSION EXPIRED" ? status : "NOMINAL",
          fromCache: status === "SESSION EXPIRED",
          dataMayBeStale: status === "SESSION EXPIRED",
        },
      },
    };
    await installTauriMock(grokPage, grokAuthSummary);
    await grokPage.goto(baseUrl, { waitUntil: "networkidle" });
    const chip = grokPage.locator(
      status === "SESSION EXPIRED" ? ".panel-cursor .chip" : ".panel-grok .chip",
    );
    await chip.waitFor();
    assert.equal(await chip.getAttribute("class"), "chip chip-auth");
    assert.equal(await chip.locator(".chip-tag").textContent(), "AUTH");
    assert.equal(await chip.locator(".chip-text").textContent(), status);
    assert.equal(await chip.getAttribute("aria-label"), `AUTH: ${status}`);
    await grokContext.close();
  }
}

async function checkEvaFiveHero(browser) {
  const summary = structuredClone(summaries.insufficient);
  Object.assign(summary.enabledProviders, { claude: false, antigravity: true, opencodego: true });
  delete summary.services.codex.fiveHourPercent;
  Object.assign(summary.services.antigravity, {
    plan: "Google AI Ultra",
    claudeSevenDayPercent: 100,
    claudeFiveHourPercent: 12,
    claudeSevenDayResetLocal: "08-03 11:59",
    claudeFiveHourResetLocal: "07-29 23:20",
  });
  summary.services.grok = {
    status: "NOMINAL", plan: "SuperGrok", unified: true, usagePercent: 18,
    periodLabel: "7D", usageResetLocal: "08-20 07:55",
    productUsage: [{ label: "BUILD", percent: 18 }],
  };

  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date(2026, 6, 29, 20, 0));
  await installTauriMock(page, summary, "normal", false, false, "ring");
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.panel-antigravity[data-slot="hero"]').waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator(".panel-opencodego .ip-bar").count(), 3);

  for (const [width, height] of [[390, 844], [960, 540], [960, 651], [1024, 651], [1160, 752], [1600, 900], [912, 1368]]) {
    await page.setViewportSize({ width, height });
    const issues = await inspectLayout(page, { width, height });
    const failures = await page.locator(".panel").evaluateAll((panels) => {
      const errors = [];
      for (const panel of panels) {
        const footer = panel.querySelector(".panel-status").getBoundingClientRect();
        const text = panel.querySelector(".chip-text");
        if (!text.clientHeight || text.scrollWidth > text.clientWidth + 1) {
          errors.push(`${panel.className}: missing or clipped status`);
        }
        for (const word of text.textContent.matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(text.firstChild, word.index);
          range.setEnd(text.firstChild, word.index + word[0].length);
          if (range.getClientRects().length > 1) errors.push(`split status word: ${word[0]}`);
        }
        for (const bar of panel.querySelectorAll(".ip-bar")) {
          const reset = bar.querySelector(".ip-bar-reset");
          const track = bar.querySelector(".ip-bar-track").getBoundingClientRect();
          if (
            track.height < 4 ||
            bar.getBoundingClientRect().bottom > footer.top ||
            !reset.clientHeight ||
            reset.scrollHeight > reset.clientHeight + 1 ||
            reset.scrollWidth > reset.clientWidth + 1
          ) {
            errors.push(`${panel.className}: clipped or overlapping ${bar.dataset.window}`);
          }
        }
      }
      return errors;
    });
    assert.deepEqual([...issues, ...failures], [], `EVA five-hero ${width}x${height}`);
  }
  await page.close();
}

async function checkCursorPanel(browser) {
  const fourPanel = {
    ...baseSummary,
    enabledProviders: {
      ...baseSummary.enabledProviders,
      grok: false,
      cursor: true,
    },
  };
  const fivePanel = {
    ...baseSummary,
    enabledProviders: {
      ...baseSummary.enabledProviders,
      cursor: true,
    },
  };
  const fiveHeroPanel = {
    ...fivePanel,
    services: {
      ...fivePanel.services,
      cursor: { ...fivePanel.services.cursor, plan: "Pro" },
    },
  };

  const contentContext = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const contentPage = await contentContext.newPage();
  await installTauriMock(contentPage, fourPanel);
  await contentPage.goto(baseUrl, { waitUntil: "networkidle" });
  await contentPage.locator(".panel-cursor").waitFor();
  assert.equal(await contentPage.locator(".panel").count(), 4);
  await assertFourPanelGrid(contentPage);
  assert.equal(await contentPage.locator(".panel-cursor .panel-plan").textContent(), "ULTRA");
  await contentPage.locator('.panel-cursor[data-meter="bar"]').waitFor();
  assert.equal(await contentPage.locator(".panel-cursor").getAttribute("data-meter"), "bar");
  assert.deepEqual(await legendWindows(contentPage, ".panel-cursor"), [
    "TOTAL",
    "CURSOR",
    "THIRD PARTY",
    "GROK BOT",
  ]);
  const cursorLegend = (await contentPage.locator(".panel-cursor .gauge-legend").textContent()) ?? "";
  assert.match(cursorLegend, /TOTAL 24/);
  assert.match(cursorLegend, /CURSOR 8/);
  assert.match(cursorLegend, /THIRD PARTY 41/);
  assert.match(cursorLegend, /GROK BOT 38/);
  assert.equal(
    (cursorLegend.match(/08-13 09:13/g) ?? []).length,
    1,
    "Total/Cursor share one billing-cycle reset",
  );
  assert.deepEqual(await inspectLayout(contentPage, { width: 1600, height: 900 }), []);
  await contentContext.close();

  const layoutContext = await browser.newContext({
    viewport: { width: 1824, height: 1216 },
    deviceScaleFactor: 1.5,
    hasTouch: true,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const layoutPage = await layoutContext.newPage();
  await installTauriMock(layoutPage, fivePanel);
  await layoutPage.goto(baseUrl, { waitUntil: "networkidle" });
  await layoutPage.locator(".panel-cursor").waitFor();
  assert.equal(await layoutPage.locator(".panel").count(), 5);
  assert.equal(await layoutPage.locator(".panels").getAttribute("data-layout"), "five-split");
  const splitColumns = await layoutPage.locator(".panels").evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
  );
  assert.equal(splitColumns, 12, "five-panel split uses a twelve-track grid");
  assert.equal(await layoutPage.locator(".panel-grok").getAttribute("data-slot"), "top-left");
  assert.equal(await layoutPage.locator(".panel-cursor").getAttribute("data-slot"), "top-right");
  assert.equal(await layoutPage.locator(".panel-grok").getAttribute("data-plan-size"), "L");
  assert.equal(await layoutPage.locator(".panel-cursor").getAttribute("data-plan-size"), "L");
  const cursorResets = (await layoutPage.locator(".panel-cursor .ip-bar-reset").allTextContents())
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  assert.deepEqual(cursorResets, ["RESET 08-13 09:13", "RESET 09-01 08:00"]);
  assert.deepEqual(await inspectLayout(layoutPage, { width: 1824, height: 1216 }), []);
  await layoutPage.screenshot({ path: join(artifactDir, "cursor-five-panels.png"), fullPage: true });
  await layoutContext.close();

  const heroContext = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const heroPage = await heroContext.newPage();
  await installTauriMock(heroPage, fiveHeroPanel);
  await heroPage.goto(baseUrl, { waitUntil: "networkidle" });
  await heroPage.locator(".panel-grok").waitFor();
  assert.equal(await heroPage.locator(".panels").getAttribute("data-layout"), "five-hero");
  assert.equal(await heroPage.locator(".panel-grok").getAttribute("data-slot"), "hero");
  assert.equal(await heroPage.locator(".panel-codex").getAttribute("data-slot"), "a");
  assert.equal(await heroPage.locator(".panel-claude").getAttribute("data-slot"), "b");
  assert.equal(await heroPage.locator(".panel-cursor").getAttribute("data-slot"), "c");
  assert.equal(await heroPage.locator(".panel-deepseek").getAttribute("data-slot"), "d");
  assert.equal(await heroPage.locator(".panel-cursor").getAttribute("data-plan-size"), "M");
  const heroGeometry = await heroPage.evaluate(() => {
    const board = document.querySelector(".panels");
    const hero = document.querySelector(".panel-grok");
    const topRight = document.querySelector(".panel-claude");
    if (!board || !hero || !topRight) return null;
    const boardRect = board.getBoundingClientRect();
    const heroRect = hero.getBoundingClientRect();
    const topRightRect = topRight.getBoundingClientRect();
    return {
      heroWidthRatio: heroRect.width / boardRect.width,
      heroHeightRatio: heroRect.height / boardRect.height,
      sideIsRight: topRightRect.left >= heroRect.right - 2,
      fillsRight: Math.abs(topRightRect.right - boardRect.right) < 4,
    };
  });
  assert.ok(heroGeometry, "five-hero geometry is measurable");
  assert.ok(
    heroGeometry.heroWidthRatio > 0.45 && heroGeometry.heroWidthRatio < 0.55,
    `hero is about half width, got ${heroGeometry.heroWidthRatio}`,
  );
  assert.ok(heroGeometry.heroHeightRatio > 0.9, `hero spans both rows, got ${heroGeometry.heroHeightRatio}`);
  assert.equal(heroGeometry.sideIsRight, true, "top-right tile sits beside the hero");
  assert.equal(heroGeometry.fillsRight, true, "top-right tile reaches the board edge");
  await heroPage.screenshot({ path: join(artifactDir, "five-hero-panels.png"), fullPage: true });
  assert.deepEqual(await inspectLayout(heroPage, { width: 1600, height: 900 }), []);
  await heroContext.close();

  const fillPanel = {
    ...fiveHeroPanel,
    services: {
      ...fiveHeroPanel.services,
      grok: { ...fiveHeroPanel.services.grok, plan: "SuperGrok" },
    },
  };
  const fillContext = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const fillPage = await fillContext.newPage();
  await installTauriMock(fillPage, fillPanel);
  await fillPage.goto(baseUrl, { waitUntil: "networkidle" });
  await fillPage.locator(".panel-grok").waitFor();
  assert.equal(await fillPage.locator(".panels").getAttribute("data-layout"), "five-fill");
  assert.equal(await fillPage.locator(".panel-codex").getAttribute("data-plan-size"), "M");
  assert.equal(await fillPage.locator(".panel-claude").getAttribute("data-plan-size"), "M");
  assert.equal(await fillPage.locator(".panel-deepseek").getAttribute("data-plan-size"), "S");
  assert.equal(await fillPage.locator(".panel-grok").getAttribute("data-plan-size"), "M");
  const fillRight = await fillPage.evaluate(() => {
    const board = document.querySelector(".panels")?.getBoundingClientRect();
    const last = document.querySelector(".panel-cursor")?.getBoundingClientRect();
    if (!board || !last) return null;
    return Math.abs(last.right - board.right);
  });
  assert.ok(fillRight != null && fillRight < 3, "five-fill last panel reaches the right edge");
  assert.deepEqual(await inspectLayout(fillPage, { width: 1600, height: 900 }), []);
  await fillContext.close();

  const persistContext = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const persistPage = await persistContext.newPage();
  const pendingHero = {
    ...fiveHeroPanel,
    services: {
      ...fiveHeroPanel.services,
      grok: { ...fiveHeroPanel.services.grok, plan: undefined },
    },
  };
  await installTauriMock(persistPage, pendingHero);
  await persistPage.goto(baseUrl, { waitUntil: "networkidle" });
  await persistPage.locator(".panel-grok").waitFor();
  assert.equal(await persistPage.locator(".panel-grok").getAttribute("data-plan-size"), "M");
  assert.equal(await persistPage.locator(".panels").getAttribute("data-layout"), "five-fill");
  await persistPage.evaluate((next) => window.__DASHBOARD_TEST__.setSummary(next), fiveHeroPanel);
  await persistPage.waitForFunction(
    () => document.querySelector(".panel-grok")?.getAttribute("data-plan-size") === "L",
  );
  assert.equal(await persistPage.locator(".panels").getAttribute("data-layout"), "five-hero");
  await persistPage.evaluate((next) => window.__DASHBOARD_TEST__.setSummary(next), pendingHero);
  await persistPage.waitForFunction(
    () => document.querySelector(".panels")?.getAttribute("data-layout") === "five-hero",
  );
  assert.equal(await persistPage.locator(".panel-grok").getAttribute("data-plan-size"), "L");
  await persistContext.close();
}

async function checkAntigravityPanel(browser) {
  const fourPanel = {
    ...baseSummary,
    enabledProviders: {
      ...baseSummary.enabledProviders,
      grok: false,
      antigravity: true,
    },
  };
  const sixPanel = {
    ...baseSummary,
    enabledProviders: {
      ...baseSummary.enabledProviders,
      cursor: true,
      antigravity: true,
    },
  };

  const contentContext = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const contentPage = await contentContext.newPage();
  await installTauriMock(contentPage, fourPanel);
  await contentPage.goto(baseUrl, { waitUntil: "networkidle" });
  await contentPage.locator(".panel-antigravity").waitFor();
  assert.equal(await contentPage.locator(".panel").count(), 4);
  await assertFourPanelGrid(contentPage);
  await contentPage.locator('.panel-antigravity[data-meter="bar"]').waitFor();
  await assertPlanPill(contentPage, ".panel-antigravity", "GOOGLE AI PRO");
  assert.deepEqual(await legendWindows(contentPage, ".panel-antigravity"), ["7D", "5H"]);
  assert.match(
    (await contentPage.locator(".panel-antigravity .gauge-legend").textContent()) ?? "",
    /7D 21/,
  );
  assert.match(
    (await contentPage.locator(".panel-antigravity .gauge-legend").textContent()) ?? "",
    /08-20 11:59/,
  );
  assert.doesNotMatch(
    (await contentPage.locator(".panel-antigravity .gauge-legend").textContent()) ?? "",
    /RESET/,
  );
  // The headline is the Gemini 7D figure, not the tighter 5H window.
  assert.match(
    (await contentPage.locator(".panel-antigravity .ip-bars-peak").textContent()) ?? "",
    /21/,
  );
  assert.deepEqual(await inspectLayout(contentPage, { width: 1600, height: 900 }), []);
  await contentContext.close();

  const layoutContext = await browser.newContext({
    viewport: { width: 1824, height: 1216 },
    deviceScaleFactor: 1.5,
    hasTouch: true,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const layoutPage = await layoutContext.newPage();
  await installTauriMock(layoutPage, sixPanel);
  await layoutPage.goto(baseUrl, { waitUntil: "networkidle" });
  await layoutPage.locator(".panel-antigravity").waitFor();
  assert.equal(await layoutPage.locator(".panel").count(), 6);
  const columns = await layoutPage.locator(".panels").evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
  );
  assert.equal(columns, 3, "six-panel wrap uses three columns");
  assert.deepEqual(await inspectLayout(layoutPage, { width: 1824, height: 1216 }), []);
  await layoutPage.screenshot({
    path: join(artifactDir, "antigravity-six-panels.png"),
    fullPage: true,
  });

  // Five grouped windows put a short reset on each chip (date for 7D, time
  // for 5H) on one line, so the Antigravity ring keeps its size.
  const groupedSix = {
    ...sixPanel,
    services: {
      ...sixPanel.services,
      antigravity: {
        ...sixPanel.services.antigravity,
        claudeSevenDayPercent: 45,
        claudeSevenDayResetLocal: "08-24 22:51",
        claudeFiveHourPercent: 100,
        claudeFiveHourResetLocal: "08-19 23:11",
        extraGroups: [
          {
            label: "CARBON",
            sevenDayPercent: 23,
            sevenDayResetLocal: "08-23 10:13",
          },
        ],
      },
    },
  };
  for (const viewport of [
    { width: 1824, height: 1216 },
    { width: 1600, height: 900 },
    { width: 1368, height: 912 },
    { width: 960, height: 540 },
  ]) {
    await layoutPage.setViewportSize(viewport);
    await installTauriMock(layoutPage, groupedSix);
    await layoutPage.goto(baseUrl, { waitUntil: "networkidle" });
    await layoutPage.locator('.panel-antigravity[data-meter="ring"]').waitFor();
    // Shown text only: the narrowest six-card layout hides the dates.
    const chips = await layoutPage
      .locator(".panel-antigravity .gauge-legend-item")
      .evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, " ").trim()));
    const dated = ["GEMINI 7D 21 08-20", "GEMINI 5H 27 14:20", "CLAUDE · GPT 7D 45 08-24", "CLAUDE · GPT 5H 100 23:11", "CARBON 7D 23 08-23"];
    const expected = viewport.width <= 960 ? dated.map((chip) => chip.replace(/ \S+$/, "")) : dated;
    assert.deepEqual(chips, expected, `grouped chips at ${viewport.width}x${viewport.height}`);
    // The ring keeps the size of its row (Claude has no banked-resets line).
    const ringWidth = (selector) =>
      layoutPage.locator(`${selector} .gauge-stage`).evaluate((el) => el.getBoundingClientRect().width);
    const [agRing, claudeRing] = [await ringWidth(".panel-antigravity"), await ringWidth(".panel-claude")];
    assert.ok(
      Math.abs(agRing - claudeRing) <= 2,
      `Antigravity ring matches its row at ${viewport.width}x${viewport.height}: ${agRing} vs ${claudeRing}`,
    );
    // Every chip stays inside the card, above the status pill.
    const chipsInside = await layoutPage.locator(".panel-antigravity").evaluate((panel) => {
      const status = panel.querySelector(".panel-status")?.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      return [...panel.querySelectorAll(".gauge-legend-item")].every((chip) => {
        const r = chip.getBoundingClientRect();
        return r.left >= box.left && r.right <= box.right && (!status || r.bottom <= status.top + 1);
      });
    });
    assert.ok(chipsInside, `grouped chips stay inside the card at ${viewport.width}x${viewport.height}`);
    assert.deepEqual(await inspectLayout(layoutPage, viewport), []);
    await layoutPage.screenshot({
      path: join(artifactDir, `antigravity-six-grouped-${viewport.width}x${viewport.height}.png`),
      fullPage: true,
    });
  }
  await layoutContext.close();

  const compactContext = await browser.newContext({
    viewport: { width: 640, height: 540 },
    hasTouch: true,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const compactPage = await compactContext.newPage();
  await installTauriMock(compactPage, sixPanel);
  await compactPage.goto(baseUrl, { waitUntil: "networkidle" });
  await compactPage.locator(".panel-antigravity").waitFor();
  assert.equal(await compactPage.locator(".panel").count(), 6);
  assert.deepEqual(await inspectLayout(compactPage, { width: 640, height: 540 }), []);
  await compactContext.close();
}

async function checkXSubscription(browser) {
  // A switched seat: Grok and Cursor share one weekly X pool.
  const unifiedGrok = {
    status: "NOMINAL",
    fromCache: false,
    dataMayBeStale: false,
    plan: "SuperGrok",
    usagePercent: 18,
    periodLabel: "7D",
    periodCaption: "WEEKLY WINDOW",
    usageResetLocal: "08-20 07:55",
    unified: true,
    productUsage: [
      { label: "CHAT", percent: 9 },
      { label: "BOT", percent: 6 },
      { label: "BUILD", percent: 3 },
      { label: "CURSOR", percent: 0 },
    ],
    prepaidBalanceCents: 0,
  };
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();

  for (const enabled of [
    { grok: true, cursor: true },
    { grok: false, cursor: true },
    { grok: true, cursor: false },
  ]) {
    const summary = {
      ...baseSummary,
      enabledProviders: { ...baseSummary.enabledProviders, ...enabled },
      services: { ...baseSummary.services, grok: unifiedGrok },
    };
    await installTauriMock(page, summary);
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator(".panel-grok").waitFor();
    assert.equal(await page.locator(".panel-cursor").count(), 0, "Cursor folds into the X card");
    assert.equal(await page.locator(".panel").count(), 4);
    assert.equal((await page.locator(".panel-grok .panel-title").textContent())?.trim(), "X");
  }

  // One 7D bar split by product, no prepaid line, no legacy tier pill.
  assert.deepEqual(await legendWindows(page, ".panel-grok"), ["7D"]);
  assert.equal(await page.locator(".panel-grok .ip-bar-seg").count(), 3);
  assert.match(
    (await page.locator(".panel-grok .ip-bar-segs").textContent()) ?? "",
    /CHAT 9.*BOT 6.*BUILD 3/,
  );
  assert.doesNotMatch((await page.locator(".panel-grok").textContent()) ?? "", /PREPAID/);
  assert.equal(await page.locator(".panel-grok .panel-plan").count(), 0);
  assert.deepEqual(await inspectLayout(page, { width: 1600, height: 900 }), []);
  await page.screenshot({ path: join(artifactDir, "x-subscription.png"), fullPage: true });

  // A failing Cursor feed stays folded into the X card (status math is in Rust).
  await installTauriMock(page, {
    ...baseSummary,
    enabledProviders: { ...baseSummary.enabledProviders, grok: false, cursor: true },
    services: {
      ...baseSummary.services,
      grok: unifiedGrok,
      cursor: { ...baseSummary.services.cursor, status: "API ERROR", fromCache: true },
    },
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".panel-grok").waitFor();
  assert.equal(await page.locator(".panel-cursor").count(), 0);

  // Ring meters (six-card grid) keep the product and group detail.
  const ringPair = {
    ...baseSummary,
    enabledProviders: {
      codex: true,
      claude: true,
      deepseek: true,
      grok: true,
      cursor: true,
      antigravity: true,
      opencodego: true,
    },
    services: {
      ...baseSummary.services,
      grok: unifiedGrok,
      antigravity: {
        ...baseSummary.services.antigravity,
        claudeSevenDayPercent: 12,
        claudeFiveHourPercent: 40,
        extraGroups: [
          {
            label: "CARBON",
            sevenDayPercent: 14,
            sevenDayResetLocal: "08-23 10:13",
          },
        ],
      },
    },
  };
  await installTauriMock(page, ringPair);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.panel-grok[data-meter="ring"]').waitFor();
  await page.locator('.panel-antigravity[data-meter="ring"]').waitFor();
  const xLegend = (await page.locator(".panel-grok .gauge-legend").textContent()) ?? "";
  assert.match(xLegend, /7D 18.*CHAT 9.*BOT 6.*BUILD 3/);
  assert.doesNotMatch(xLegend, /CURSOR/, "a 0% product is not listed");
  // One pool, one ring: the products split the pool arc instead of taking
  // an inner ring of their own.
  assert.equal(await page.locator(".panel-grok .gauge-stage").getAttribute("data-rings"), "1");
  assert.equal(await page.locator(".panel-grok .gauge-seg[data-seg]").count(), 3);
  const agLegend = (await page.locator(".panel-antigravity .gauge-legend").textContent()) ?? "";
  assert.match(agLegend, /GEMINI 7D 21.*GEMINI 5H 27.*CLAUDE · GPT 7D 12.*CLAUDE · GPT 5H 40.*CARBON 7D 14/);
  // The ring draws Gemini, so the Gemini 7D readout sits on the outer arc.
  assert.match(
    (await page.locator(".panel-antigravity .gauge-stage").getAttribute("aria-label")) ?? "",
    /usage: GEMINI 7D 21%.*GEMINI 5H 27%.*CLAUDE/,
  );
  assert.match((await page.locator(".panel-antigravity .gauge-readout").textContent()) ?? "", /21/);
  assert.deepEqual(await inspectLayout(page, { width: 1600, height: 900 }), []);
  await page.screenshot({ path: join(artifactDir, "x-subscription-rings.png"), fullPage: true });

  // When Gemini is busier and has a single window, the ring draws only that
  // window; Claude/GPT never takes the inner ring.
  await installTauriMock(page, {
    ...ringPair,
    services: {
      ...ringPair.services,
      antigravity: {
        ...ringPair.services.antigravity,
        fiveHourPercent: undefined,
        claudeFiveHourPercent: 20,
      },
    },
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.panel-antigravity[data-meter="ring"]').waitFor();
  assert.equal(
    await page.locator(".panel-antigravity .gauge-stage").getAttribute("data-rings"),
    "1",
  );
  assert.match(
    (await page.locator(".panel-antigravity .gauge-legend").textContent()) ?? "",
    /CLAUDE · GPT 7D 12/,
  );

  // A summary without the Gemini group (seen 2026-10-16) rings Claude/GPT.
  await installTauriMock(page, {
    ...ringPair,
    services: {
      ...ringPair.services,
      antigravity: {
        ...ringPair.services.antigravity,
        fiveHourPercent: undefined,
        sevenDayPercent: undefined,
        fiveHourResetLocal: undefined,
        sevenDayResetLocal: undefined,
      },
    },
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.panel-antigravity[data-meter="ring"]').waitFor();
  assert.equal(
    await page.locator(".panel-antigravity .gauge-stage").getAttribute("data-rings"),
    "2",
  );
  const claudeOnly = (await page.locator(".panel-antigravity .gauge-legend").textContent()) ?? "";
  assert.match(claudeOnly, /CLAUDE · GPT 7D 12.*CLAUDE · GPT 5H 40/);
  assert.doesNotMatch(claudeOnly, /GEMINI/);

  // The classic ring skin keeps a distinct tint per X segment.
  const fourX = {
    ...baseSummary,
    enabledProviders: { ...baseSummary.enabledProviders, grok: true, cursor: true },
    services: { ...baseSummary.services, grok: unifiedGrok },
  };
  await installTauriMock(page, fourX, "normal", false, false, "ring");
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.dashboard[data-art="ring"] .panel-grok .ip-bar-seg').first().waitFor();
  const segColors = await page
    .locator(".panel-grok .ip-bar-seg")
    .evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
  assert.equal(segColors.length, 3);
  assert.equal(new Set(segColors).size, 3, `ring-skin segments share a tint: ${segColors}`);

  // Unswitched accounts keep separate Grok and Cursor cards.
  const legacy = {
    ...baseSummary,
    enabledProviders: { ...baseSummary.enabledProviders, grok: true, cursor: true },
  };
  await installTauriMock(page, legacy);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".panel-cursor").waitFor();
  assert.equal((await page.locator(".panel-grok .panel-title").textContent())?.trim(), "GROK");

  // Antigravity's Claude and GPT group renders under its own heading.
  const withClaude = {
    ...baseSummary,
    enabledProviders: { ...baseSummary.enabledProviders, grok: false, antigravity: true },
    services: {
      ...baseSummary.services,
      antigravity: {
        ...baseSummary.services.antigravity,
        claudeSevenDayPercent: 12,
        claudeFiveHourPercent: 40,
        claudeSevenDayResetLocal: "08-20 11:59",
        claudeFiveHourResetLocal: "08-19 14:20",
        extraGroups: [
          {
            label: "CARBON",
            sevenDayPercent: 14,
            sevenDayResetLocal: "08-23 10:13",
          },
        ],
      },
    },
  };
  await installTauriMock(page, withClaude);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.panel-antigravity[data-meter="bar"]').waitFor();
  assert.deepEqual(
    await page.locator(".panel-antigravity .ip-bar-group").allTextContents(),
    ["GEMINI", "CLAUDE · GPT", "CARBON"],
  );
  assert.equal(await page.locator(".panel-antigravity .ip-bar").count(), 5);
  // Gemini 7D heads the card even when Claude/GPT 5H is busier.
  assert.match(
    (await page.locator(".panel-antigravity .ip-bars-peak").textContent()) ?? "",
    /21/,
  );
  assert.deepEqual(await inspectLayout(page, { width: 1600, height: 900 }), []);
  await context.close();
}

async function checkRateLimitStatusChips(browser) {
  for (const fromCache of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1368, height: 912 } });
    const page = await context.newPage();
    const rateLimitedSummary = {
      ...baseSummary,
      status: "error",
      services: {
        ...baseSummary.services,
        codex: {
          ...baseSummary.services.codex,
          status: "RATE LIMITED",
          fromCache,
          dataMayBeStale: true,
        },
      },
    };
    await installTauriMock(page, rateLimitedSummary);
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    const chip = page.locator(".panel-codex .chip");
    await chip.waitFor();
    assert.equal(await chip.getAttribute("class"), "chip chip-warn");
    assert.equal(await chip.locator(".chip-tag").textContent(), "LIMIT");
    assert.equal(await chip.locator(".chip-text").textContent(), "RATE LIMITED");
    assert.equal(await chip.getAttribute("aria-label"), "LIMIT: RATE LIMITED");
    await context.close();
  }

  // A spent OpenCode Go window is a limit, not an error.
  const context = await browser.newContext({ viewport: { width: 1368, height: 912 } });
  const page = await context.newPage();
  await installTauriMock(page, {
    ...baseSummary,
    enabledProviders: { ...baseSummary.enabledProviders, opencodego: true },
    services: {
      ...baseSummary.services,
      opencodego: { ...baseSummary.services.opencodego, status: "QUOTA EXHAUSTED", weeklyPercent: 100 },
    },
  });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  const exhausted = page.locator(".panel-opencodego .chip");
  await exhausted.waitFor();
  assert.equal(await exhausted.getAttribute("class"), "chip chip-warn");
  assert.equal(await exhausted.locator(".chip-tag").textContent(), "LIMIT");
  await context.close();
}

async function checkMascotMoods(browser) {
  const cases = [
    {
      name: "idle",
      mood: "idle",
      services: {
        ...baseSummary.services,
        claude: { ...baseSummary.services.claude, fiveHourPercent: 12, sevenDayPercent: 20 },
      },
    },
    {
      name: "focus",
      mood: "focus",
      services: {
        ...baseSummary.services,
        claude: { ...baseSummary.services.claude, fiveHourPercent: 42, sevenDayPercent: 55 },
      },
    },
    {
      name: "tense",
      mood: "tense",
      services: {
        ...baseSummary.services,
        claude: { ...baseSummary.services.claude, fiveHourPercent: 71, sevenDayPercent: 80 },
      },
    },
    {
      name: "over",
      mood: "over",
      services: {
        ...baseSummary.services,
        claude: { ...baseSummary.services.claude, fiveHourPercent: 91, sevenDayPercent: 88 },
      },
    },
    {
      // A spent 5H window worries the mascot, but the 7D headline stays calm.
      name: "over-5h",
      mood: "over",
      services: {
        ...baseSummary.services,
        claude: { ...baseSummary.services.claude, fiveHourPercent: 91, sevenDayPercent: 20 },
      },
    },
    {
      name: "error",
      mood: "error",
      services: {
        ...baseSummary.services,
        claude: { ...baseSummary.services.claude, status: "LOGIN REQUIRED" },
      },
    },
  ];

  for (const testCase of cases) {
    const context = await browser.newContext({ viewport: { width: 1368, height: 912 } });
    const page = await context.newPage();
    await installTauriMock(page, {
      ...baseSummary,
      services: testCase.services,
    });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    const mascot = page.locator(".panel-claude .panel-mascot");
    await mascot.waitFor();
    assert.equal(await mascot.getAttribute("data-mascot"), testCase.mood, testCase.name);
    const src = await mascot.getAttribute("src");
    assert.match(src ?? "", /claude-/);
    if (testCase.name === "over") {
      assert.equal(await page.locator(".panel-claude .ip-bars").getAttribute("data-tone"), "danger");
      assert.equal(
        await page.locator(".panel-claude .ip-bars-peak").evaluate((el) => el.classList.contains("is-pulse")),
        true,
      );
      // The headline is 7D (88%), not the busier 5H window (91%).
      assert.match((await page.locator(".panel-claude .ip-bars-peak").textContent()) ?? "", /88/);
    }
    if (testCase.name === "tense") {
      assert.equal(await page.locator(".panel-claude .ip-bars").getAttribute("data-tone"), "warn");
    }
    if (testCase.name === "over-5h") {
      const peak = page.locator(".panel-claude .ip-bars-peak");
      assert.match((await peak.textContent()) ?? "", /20/);
      assert.equal(await peak.getAttribute("data-tone"), "ok");
      assert.equal(await peak.evaluate((el) => el.classList.contains("is-pulse")), false);
    }
    // Each bar carries its own tone so its fill turns amber or red.
    const barTones = await page
      .locator(".panel-claude .ip-bar")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-tone")));
    const expectedTone = { over: "danger", tense: "warn" }[testCase.name];
    if (expectedTone) assert.deepEqual(barTones, [expectedTone, expectedTone], testCase.name);
    assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);
    await context.close();
  }

  const deepseekContext = await browser.newContext({ viewport: { width: 1368, height: 912 } });
  const deepseekPage = await deepseekContext.newPage();
  await installTauriMock(deepseekPage, baseSummary);
  await deepseekPage.goto(baseUrl, { waitUntil: "networkidle" });
  assert.equal(
    await deepseekPage.locator(".panel-deepseek .panel-mascot").getAttribute("data-mascot"),
    "idle",
  );
  await deepseekContext.close();
}

async function checkUsageVariants(browser) {
  const dualWindowCodex = baseSummary.services.codex;
  const weeklyOnlyCodex = {
    status: "NOMINAL",
    fromCache: false,
    dataMayBeStale: false,
    plan: "pro",
    sevenDayPercent: 61,
    sevenDayResetLocal: "07-29 01:02",
    resetCreditsAvailable: 3,
    resetCreditsExpireLocal: "08-15 12:00",
  };
  const dualWindowClaude = baseSummary.services.claude;

  const variants = [
    {
      name: "codex-weekly-only",
      summary: {
        ...baseSummary,
        services: {
          ...baseSummary.services,
          codex: weeklyOnlyCodex,
        },
      },
      codexLabels: ["7D"],
      claudeLabels: ["7D", "5H"],
    },
    {
      name: "claude-weekly-only",
      summary: {
        ...baseSummary,
        services: {
          ...baseSummary.services,
          codex: dualWindowCodex,
          claude: {
            status: "NOMINAL",
            fromCache: false,
            dataMayBeStale: false,
            sevenDayPercent: 28,
            sevenDayResetLocal: "07-29 09:30",
          },
        },
      },
      codexLabels: ["7D", "5H"],
      claudeLabels: ["7D"],
    },
    {
      name: "claude-extra-only",
      summary: {
        ...baseSummary,
        services: {
          ...baseSummary.services,
          codex: dualWindowCodex,
          claude: {
            status: "NOMINAL",
            fromCache: false,
            dataMayBeStale: false,
            extraUsagePercent: 12.5,
          },
        },
      },
      codexLabels: ["7D", "5H"],
      claudeLabels: ["EXTRA"],
    },
    {
      name: "codex-dual-window",
      summary: {
        ...baseSummary,
        services: {
          ...baseSummary.services,
          codex: dualWindowCodex,
          claude: dualWindowClaude,
        },
      },
      codexLabels: ["7D", "5H"],
      claudeLabels: ["7D", "5H"],
    },
    {
      name: "claude-banked-resets",
      summary: {
        ...baseSummary,
        services: {
          ...baseSummary.services,
          codex: dualWindowCodex,
          claude: {
            ...dualWindowClaude,
            resetCreditsAvailable: 2,
            resetCreditsExpireLocal: "08-01 09:00",
          },
        },
      },
      codexLabels: ["7D", "5H"],
      claudeLabels: ["7D", "5H"],
      claudeResets: "2 AVAILABLE · FIRST EXP 08-01 09:00",
    },
  ];

  for (const variant of variants) {
    const viewport = { width: 1368, height: 912 };
    const context = await browser.newContext({
      viewport,
      hasTouch: true,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await installTauriMock(page, variant.summary);
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator(".panel").first().waitFor();

    assert.deepEqual(await legendWindows(page, ".panel-codex"), variant.codexLabels);
    assert.equal(await page.locator(".panel-codex .reset-credits").count(), 1);
    await page.locator(".panel-codex .reset-credits", { hasText: "3 AVAILABLE" }).waitFor();
    await page.locator(".panel-codex .reset-credits", { hasText: "FIRST EXP" }).waitFor();
    assert.deepEqual(await legendWindows(page, ".panel-claude"), variant.claudeLabels);
    if (variant.claudeResets) {
      await page.locator(".panel-claude .reset-credits", { hasText: variant.claudeResets }).waitFor();
    } else {
      assert.equal(await page.locator(".panel-claude .reset-credits").count(), 0);
    }
    assert.deepEqual(await legendWindows(page, ".panel-grok"), ["7D", "MONTH"]);
    assert.deepEqual(await inspectLayout(page, viewport), []);
    assert.deepEqual(pageErrors, [], `${variant.name} page errors`);
    await page.screenshot({ path: join(artifactDir, `${variant.name}.png`), fullPage: true });
    await context.close();
  }
}

async function checkLowPowerMode(browser) {
  const sixRings = {
    ...summaries.normal,
    enabledProviders: {
      codex: true,
      claude: true,
      deepseek: true,
      grok: true,
      cursor: true,
      antigravity: true,
    },
  };
  const context = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await installTauriMock(page, sixRings);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.dashboard[data-low-power="false"]').waitFor();
  await page.locator(".gauge-stage[data-mood='focus'] .panel-mascot").first().waitFor();

  assert.match(
    await page
      .locator(".gauge-stage[data-mood='focus'] .panel-mascot")
      .first()
      .evaluate((element) => getComputedStyle(element).animationName),
    /^mascot-float/,
  );
  assert.equal(
    await page.locator(".scanlines").evaluate((element) => getComputedStyle(element).display),
    "none",
  );
  assert.equal(await page.locator(".clock").getAttribute("data-cadence"), "second");
  assert.match((await page.locator(".clock").textContent()) ?? "", /^\d{2}:\d{2}:\d{2}$/);

  await page.locator(".tm-settings").click();
  const toggle = page.locator('input[name="lowPowerMode"]');
  assert.equal(await toggle.isChecked(), false);
  await page.locator(".performance-option").click();
  await page.locator(".settings-save").click();
  await page.locator('.dashboard[data-low-power="true"]').waitFor();

  assert.equal(
    await page
      .locator(".gauge-stage[data-mood='focus'] .panel-mascot")
      .first()
      .evaluate((element) => getComputedStyle(element).animationName),
    "none",
  );
  assert.equal(
    await page.locator(".scanlines").evaluate((element) => getComputedStyle(element).display),
    "none",
  );
  assert.equal(await page.locator(".gauge-stage").count(), 6);
  assert.equal(await page.locator(".clock").getAttribute("data-cadence"), "minute");
  assert.match((await page.locator(".clock").textContent()) ?? "", /^\d{2}:\d{2}$/);
  assert.equal(
    await page.evaluate(() =>
      document.getAnimations().filter((animation) => animation.playState === "running").length,
    ),
    0,
  );
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);
  assert.deepEqual(pageErrors, [], "low-power page errors");
  assert.deepEqual(await page.evaluate(() => window.__DASHBOARD_TEST__.saveCalls[0]), {
    enabledProviders: null,
    windowMode: null,
    lowPowerMode: true,
  });

  await page.locator(".tm-settings").click();
  assert.equal(await toggle.isChecked(), true);
  await page.locator(".performance-option").click();
  await page.locator(".settings-save").click();
  await page.locator('.dashboard[data-low-power="false"]').waitFor();
  assert.equal(await page.locator(".clock").getAttribute("data-cadence"), "second");
  assert.deepEqual(await page.evaluate(() => window.__DASHBOARD_TEST__.saveCalls[1]), {
    enabledProviders: null,
    windowMode: null,
    lowPowerMode: false,
  });
  await context.close();

  const persistedContext = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  const persistedPage = await persistedContext.newPage();
  await installTauriMock(persistedPage, summaries.normal, "normal", false, true);
  await persistedPage.goto(baseUrl, { waitUntil: "networkidle" });
  await persistedPage.locator('.dashboard[data-low-power="true"]').waitFor();
  await persistedPage.locator(".tm-settings").click();
  assert.equal(await persistedPage.locator('input[name="lowPowerMode"]').isChecked(), true);
  await persistedContext.close();

  for (const viewport of [
    { width: 640, height: 540 },
    { width: 684, height: 912 },
  ]) {
    const compactContext = await browser.newContext({
      viewport,
      hasTouch: true,
      reducedMotion: "no-preference",
      colorScheme: "dark",
    });
    const compactPage = await compactContext.newPage();
    const compactErrors = [];
    compactPage.on("pageerror", (error) => compactErrors.push(error.message));
    await installTauriMock(compactPage, summaries.normal, "normal", false, true);
    await compactPage.goto(baseUrl, { waitUntil: "networkidle" });
    await compactPage.locator('.dashboard[data-low-power="true"]').waitFor();
    assert.deepEqual(await inspectLayout(compactPage, viewport), []);
    await compactPage.locator(".tm-settings").click();
    const dialog = compactPage.locator(".settings-dialog");
    await dialog.waitFor();
    const dialogBox = await dialog.boundingBox();
    assert.ok(dialogBox, `${viewport.width}x${viewport.height} settings dialog missing`);
    assert.ok(dialogBox.x >= 0 && dialogBox.x + dialogBox.width <= viewport.width + 1);
    assert.ok(dialogBox.y >= 0 && dialogBox.y + dialogBox.height <= viewport.height + 1);
    assert.equal(await compactPage.locator(".provider-grid .provider-option").count(), 6);
    await compactPage.locator(".provider-option.provider-x").scrollIntoViewIfNeeded();
    await compactPage.locator(".provider-option.provider-opencodego").scrollIntoViewIfNeeded();
    assert.equal(await compactPage.locator(".provider-option.provider-x").isVisible(), true);
    assert.equal(
      await compactPage.locator(".provider-option.provider-opencodego").isVisible(),
      true,
    );
    await compactPage.locator(".settings-save").scrollIntoViewIfNeeded();
    assert.equal(await compactPage.locator(".settings-save").isVisible(), true);
    assert.deepEqual(compactErrors, [], `${viewport.width}x${viewport.height} low-power errors`);
    await compactContext.close();
  }
}

async function checkIpPlanCards(browser) {
  const viewport = { width: 1600, height: 900 };
  const five = {
    ...baseSummary,
    enabledProviders: {
      ...baseSummary.enabledProviders,
      cursor: true,
    },
  };

  async function open(summary, size = viewport) {
    const context = await browser.newContext({
      viewport: size,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    await installTauriMock(page, summary);
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator(".panel").first().waitFor();
    await page.locator('.dashboard[data-art="ip"]').waitFor();
    return { context, page };
  }

  {
    const { context, page } = await open(five);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-split");
    assert.equal(await page.locator(".panel-grok").getAttribute("data-meter"), "bar");
    assert.equal(await page.locator(".panel-cursor").getAttribute("data-meter"), "bar");
    assert.equal(await page.locator(".panel-codex").getAttribute("data-meter"), "ring");
    assert.equal(await page.locator(".panel-claude").getAttribute("data-meter"), "ring");
    assert.equal(await page.locator(".panel-deepseek").getAttribute("data-meter"), "ring");
    await assertPlanPill(page, ".panel-grok", "SUPERGROK HEAVY");
    await assertPlanPill(page, ".panel-cursor", "ULTRA");
    await assertPlanPill(page, ".panel-codex", "PRO");
    assert.match(
      (await page.locator(".panel-grok .reset-credits").textContent()) ?? "",
      /BANKED RESETS/,
    );
    await assertIpTitles(page);
    assert.deepEqual(await inspectLayout(page, viewport), []);
    await page.screenshot({ path: join(artifactDir, "ip-plan-five-split.png"), fullPage: true });
    await context.close();
  }

  {
    const summary = {
      ...baseSummary,
      enabledProviders: {
        codex: true,
        claude: true,
        deepseek: false,
        grok: true,
        cursor: true,
        antigravity: true,
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-split");
    assert.equal(await page.locator(".panel-antigravity").getAttribute("data-meter"), "ring");
    assert.equal(await page.locator(".panel-antigravity").getAttribute("data-plan-size"), "M");
    await assertPlanPill(page, ".panel-antigravity", "GOOGLE AI PRO");
    assert.match(
      (await page.locator(".panel-antigravity .gauge-readout").textContent()) ?? "",
      /21/,
    );
    assert.doesNotMatch(
      (await page.locator(".panel-antigravity").textContent()) ?? "",
      /\bFREE\b/,
    );
    await page.screenshot({
      path: join(artifactDir, "ip-plan-ag-compact-ring.png"),
      fullPage: true,
    });
    await context.close();
  }

  {
    const summary = {
      ...baseSummary,
      enabledProviders: {
        codex: true,
        claude: true,
        deepseek: false,
        grok: true,
        cursor: true,
        antigravity: true,
      },
      services: {
        ...baseSummary.services,
        antigravity: { ...baseSummary.services.antigravity, plan: "Antigravity" },
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panel-antigravity .panel-plan").count(), 0);
    assert.doesNotMatch(
      (await page.locator(".panel-antigravity").textContent()) ?? "",
      /\bFREE\b/,
    );
    await context.close();
  }

  {
    const summary = {
      ...five,
      services: {
        ...five.services,
        cursor: { ...five.services.cursor, plan: "Pro" },
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-hero");
    assert.equal(await page.locator(".panel-grok").getAttribute("data-meter"), "bar");
    assert.equal(await page.locator(".panel-cursor").getAttribute("data-meter"), "ring");
    assert.equal(await page.locator(".panel-cursor").getAttribute("data-plan-size"), "M");
    await assertPlanPill(page, ".panel-grok", "SUPERGROK HEAVY");
    await assertPlanPill(page, ".panel-cursor", "PRO");
    await assertIpTitles(page);
    assert.deepEqual(await inspectLayout(page, viewport), []);
    await page.screenshot({ path: join(artifactDir, "ip-plan-five-hero.png"), fullPage: true });
    await context.close();
  }

  {
    const summary = {
      ...five,
      services: {
        ...five.services,
        grok: { ...five.services.grok, plan: "SuperGrok" },
        cursor: { ...five.services.cursor, plan: "Pro" },
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-fill");
    await assertPlanPill(page, ".panel-grok", "SUPERGROK");
    await assertPlanPill(page, ".panel-cursor", "PRO");
    await assertIpTitles(page);
    assert.deepEqual(await inspectLayout(page, viewport), []);
    await page.screenshot({ path: join(artifactDir, "ip-plan-five-fill.png"), fullPage: true });
    await context.close();
  }

  {
    const summary = {
      ...baseSummary,
      enabledProviders: {
        codex: true,
        claude: false,
        deepseek: true,
        grok: true,
        cursor: true,
        antigravity: true,
      },
      services: {
        ...baseSummary.services,
        grok: { ...baseSummary.services.grok, plan: "SuperGrok" },
        cursor: { ...baseSummary.services.cursor, plan: "Pro" },
        antigravity: { ...baseSummary.services.antigravity, plan: "Google AI Ultra" },
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-hero");
    assert.equal(await page.locator(".panel-antigravity").getAttribute("data-slot"), "hero");
    assert.equal(await page.locator(".panel-antigravity").getAttribute("data-meter"), "bar");
    assert.equal(await page.locator(".panel-grok").getAttribute("data-meter"), "ring");
    await assertPlanPill(page, ".panel-antigravity", "GOOGLE AI ULTRA");
    await assertPlanPill(page, ".panel-grok", "SUPERGROK");
    await assertPlanPill(page, ".panel-cursor", "PRO");
    await assertIpTitles(page);
    assert.deepEqual(await inspectLayout(page, viewport), []);
    await page.screenshot({ path: join(artifactDir, "ip-plan-ag-ultra-hero.png"), fullPage: true });
    await context.close();
  }

  {
    const summary = {
      ...five,
      services: {
        ...five.services,
        grok: { ...five.services.grok, plan: "Free" },
        cursor: { ...five.services.cursor, plan: "Hobby" },
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-fill");
    assert.equal(await page.locator(".panel-grok").getAttribute("data-plan-size"), "S");
    assert.equal(await page.locator(".panel-cursor").getAttribute("data-plan-size"), "S");
    await assertPlanPill(page, ".panel-grok", "FREE");
    await assertPlanPill(page, ".panel-cursor", "HOBBY");
    await assertIpTitles(page);
    assert.deepEqual(await inspectLayout(page, viewport), []);
    await context.close();
  }

  {
    const summary = {
      ...five,
      services: {
        ...five.services,
        cursor: { ...five.services.cursor, plan: "Enterprise" },
      },
    };
    const { context, page } = await open(summary);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-split");
    assert.equal(await page.locator(".panel-cursor").getAttribute("data-meter"), "bar");
    await assertPlanPill(page, ".panel-cursor", "ENTERPRISE");
    await assertPlanPill(page, ".panel-grok", "SUPERGROK HEAVY");
    assert.deepEqual(await inspectLayout(page, viewport), []);
    await context.close();
  }

  {
    const compact = { width: 960, height: 540 };
    const { context, page } = await open(five, compact);
    assert.equal(await page.locator(".panels").getAttribute("data-layout"), "five-split");
    await assertPlanPill(page, ".panel-grok", "SUPERGROK HEAVY");
    await assertPlanPill(page, ".panel-cursor", "ULTRA");
    await assertIpTitles(page);
    assert.deepEqual(await inspectLayout(page, compact), []);
    await page.screenshot({ path: join(artifactDir, "ip-plan-five-split-compact.png"), fullPage: true });
    await context.close();
  }
}

async function checkArtSkin(browser) {
  const context = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await installTauriMock(page, summaries.normal);
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator('.dashboard[data-art="ip"]').waitFor();
  assert.equal(await page.locator(".panel-mascot").first().getAttribute("data-pack"), "ip");
  assert.equal(await page.locator(".panel[data-emerge]").count(), await page.locator(".panel").count());
  assert.equal(await page.locator(".rail").evaluate((el) => getComputedStyle(el).display), "none");
  const ipFill = await page.evaluate(() => {
    const panels = document.querySelector(".panels");
    const dash = document.querySelector(".dashboard");
    if (!panels || !dash) return { w: 0, h: 0 };
    const panelRect = panels.getBoundingClientRect();
    const dashRect = dash.getBoundingClientRect();
    return {
      w: panelRect.width / Math.max(dashRect.width, 1),
      h: panelRect.height / Math.max(dashRect.height, 1),
    };
  });
  assert.ok(ipFill.w >= 0.9, `IP panels should fill width, got ${ipFill.w.toFixed(3)}`);
  assert.ok(ipFill.h >= 0.84, `IP panels should fill height, got ${ipFill.h.toFixed(3)}`);
  assert.deepEqual(await inspectLayout(page, { width: 1368, height: 912 }), []);

  await page.locator(".tm-settings").click();
  assert.equal(await page.locator('input[name="artSkin"][value="ip"]').isChecked(), true);
  await page
    .locator('label.window-mode-option:has(input[name="artSkin"][value="ring"])')
    .click();
  await page.locator(".settings-save").click();
  await page.locator('.dashboard[data-art="ring"]').waitFor();
  assert.equal(
    await page.locator(".panel-deepseek .ip-bars").evaluate((el) => getComputedStyle(el).alignItems),
    "center",
  );
  assert.equal(
    await page.locator(".panel-deepseek .ip-bars-peak").evaluate((el) => getComputedStyle(el).textAlign),
    "center",
  );
  assert.equal(await page.locator(".panel-mascot").count(), 0);
  assert.ok((await page.locator(".ip-bars").count()) >= 1);
  assert.equal(await page.locator(".gauge-stage").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.__DASHBOARD_TEST__.saveCalls[0]), {
    enabledProviders: null,
    windowMode: null,
    artSkin: "ring",
  });
  assert.deepEqual(pageErrors, [], "art-skin page errors");
  await page.screenshot({ path: join(artifactDir, "art-skin-ring.png"), fullPage: true });
  await context.close();

  const fiveSplit = {
    ...summaries.normal,
    enabledProviders: {
      ...summaries.normal.enabledProviders,
      cursor: true,
    },
  };
  const splitContext = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  const splitPage = await splitContext.newPage();
  const splitErrors = [];
  splitPage.on("pageerror", (error) => splitErrors.push(error.message));
  await installTauriMock(splitPage, fiveSplit, "normal", false, false, "ip");
  await splitPage.goto(baseUrl, { waitUntil: "networkidle" });
  await splitPage.locator('.dashboard[data-art="ip"]').waitFor();
  assert.equal(await splitPage.locator(".panels").getAttribute("data-layout"), "five-split");
  await splitPage.locator('.panel-grok[data-meter="bar"]').waitFor();
  await splitPage.locator('.panel-cursor[data-meter="bar"]').waitFor();
  assert.equal(await splitPage.locator(".panel-codex").getAttribute("data-meter"), "ring");
  assert.equal(await splitPage.locator(".panel-claude").getAttribute("data-meter"), "ring");
  assert.equal(await splitPage.locator(".panel-deepseek").getAttribute("data-meter"), "ring");
  const grokColumns = await splitPage.locator(".panel-grok .panel-body").evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
  );
  assert.ok(grokColumns >= 2, `wide Grok body should be two columns, got ${grokColumns}`);
  assert.notEqual(
    await splitPage.locator(".panel-grok .ip-bars").evaluate((element) => getComputedStyle(element).display),
    "none",
  );
  assert.equal(await splitPage.locator(".panel-grok .gauge-stage").count(), 0);
  assert.equal(await splitPage.locator(".panel-codex .gauge-stage").count(), 1);
  const grokWindows = await splitPage
    .locator(".panel-grok .ip-bar")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-window")).filter(Boolean));
  assert.deepEqual(grokWindows, ["7D", "MONTH"]);
  const grokMascot = await splitPage.locator(".panel-grok .panel-mascot").boundingBox();
  assert.ok(
    grokMascot && grokMascot.height >= 140,
    `Grok mascot should fill the stage, got ${grokMascot?.height ?? 0}px`,
  );
  assert.equal(await splitPage.locator(".panel-grok").getAttribute("data-emerge"), "left");
  const grokBars = await splitPage.locator(".panel-grok .ip-bars").boundingBox();
  assert.ok(
    grokMascot && grokBars && grokBars.x > grokMascot.x + 40,
    `Grok should sit on the left of the bars, mascot.x=${grokMascot?.x ?? 0} bars.x=${grokBars?.x ?? 0}`,
  );
  const grokFlip = await splitPage
    .locator(".panel-grok .ip-portrait")
    .evaluate((element) => getComputedStyle(element).transform);
  assert.doesNotMatch(
    grokFlip,
    /matrix3?d?\(-1/,
    `Grok portrait should face the usage bars unflipped, got ${grokFlip}`,
  );
  assert.match(
    (await splitPage.locator(".panel-grok .ip-bar-reset").first().textContent()) ?? "",
    /RESET/,
  );
  assert.equal(await splitPage.locator(".panel-claude").getAttribute("data-tone"), "warn");
  const claudeReadout = await splitPage.locator(".panel-claude .gauge-readout").evaluate((el) => {
    const style = getComputedStyle(el);
    return { color: style.color, bg: style.backgroundColor };
  });
  assert.notEqual(claudeReadout.bg, "rgba(0, 0, 0, 0)", "ring peak should sit on an ink chip");
  assert.match(
    (await splitPage.locator(".panel-codex .gauge-legend").textContent()) ?? "",
    /7D 61/,
  );
  assert.match(
    (await splitPage.locator(".panel-codex .gauge-legend").textContent()) ?? "",
    /07-29 01:02/,
  );
  assert.doesNotMatch(
    (await splitPage.locator(".panel-codex .gauge-legend").textContent()) ?? "",
    /RESET/,
  );
  const titleStyles = await splitPage.locator(".panel-title").evaluateAll((els) =>
    els.map((el) => {
      const style = getComputedStyle(el);
      return { color: style.color, shadow: style.textShadow };
    }),
  );
  assert.ok(titleStyles.length >= 5, `expected five IP titles, got ${titleStyles.length}`);
  assert.ok(
    titleStyles.every(
      ({ color, shadow }) =>
        (color === "rgb(255, 248, 240)" || color === "rgb(18, 18, 18)") && shadow === "none",
    ),
    `IP titles should use crisp solid onField ink without muddy stroke, got ${JSON.stringify(titleStyles)}`,
  );
  const grokPlan = await splitPage.locator(".panel-grok .panel-plan").evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      text: (el.textContent ?? "").trim(),
      whiteSpace: style.whiteSpace,
      lines: el.getClientRects().length,
    };
  });
  assert.equal(grokPlan.text, "SUPERGROK HEAVY");
  assert.equal(grokPlan.whiteSpace, "nowrap");
  assert.equal(grokPlan.lines, 1, "SUPERGROK HEAVY should hug one line without leftover black");
  const clockBox = await splitPage.locator(".clockwrap").boundingBox();
  const settingsBox = await splitPage.locator(".tm-settings").boundingBox();
  assert.ok(clockBox && settingsBox, "clock and settings should render");
  const chromeGap = settingsBox.x - (clockBox.x + clockBox.width);
  assert.ok(
    chromeGap >= 24,
    `clock and settings should stay apart, gap=${chromeGap.toFixed(1)}`,
  );
  const ringFit = await splitPage.locator(".panel-codex .gauge-stage").evaluate((stage) => {
    const figure = stage.querySelector(".gauge-figure");
    if (!figure) return null;
    const stageRect = stage.getBoundingClientRect();
    const figureRect = figure.getBoundingClientRect();
    const stageSize = Math.min(stageRect.width, stageRect.height);
    const inset = Math.min(
      figureRect.left - stageRect.left,
      figureRect.top - stageRect.top,
      stageRect.right - figureRect.right,
      stageRect.bottom - figureRect.bottom,
    );
    return {
      ratio: Math.min(figureRect.width, figureRect.height) / stageSize,
      inset,
      radius: getComputedStyle(figure).borderRadius,
    };
  });
  assert.ok(ringFit && ringFit.ratio <= 0.7, `ring mascot should sit inside the hole, ratio=${ringFit?.ratio}`);
  assert.ok(ringFit && ringFit.inset >= 12, `ring mascot should clear the ring stroke, inset=${ringFit?.inset}`);
  assert.equal(ringFit?.radius, "50%");
  assert.deepEqual(await inspectLayout(splitPage, { width: 1368, height: 912 }), []);
  assert.deepEqual(splitErrors, [], "IP five-split page errors");
  await splitPage.screenshot({ path: join(artifactDir, "art-skin-ip-five-split.png"), fullPage: true });
  await splitContext.close();

  const persistedContext = await browser.newContext({
    viewport: { width: 1368, height: 912 },
    reducedMotion: "no-preference",
    colorScheme: "dark",
  });
  const persistedPage = await persistedContext.newPage();
  await installTauriMock(persistedPage, summaries.normal, "normal", false, false, "ip");
  await persistedPage.goto(baseUrl, { waitUntil: "networkidle" });
  await persistedPage.locator('.dashboard[data-art="ip"]').waitFor();
  await persistedPage.locator(".tm-settings").click();
  assert.equal(await persistedPage.locator('input[name="artSkin"][value="ip"]').isChecked(), true);
  await persistedContext.close();
}

async function checkJudgeDemo(browser) {
  const judgeViewports = [
    { name: "surface", width: 1368, height: 912 },
    { name: "compact", width: 960, height: 540 },
    { name: "snap", width: 684, height: 912 },
  ];

  for (const viewport of judgeViewports) {
    const context = await browser.newContext({
      viewport,
      hasTouch: true,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    await installTauriMock(page, summaries.normal, "normal", true);
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator(".tm-demo", { hasText: "SYNTHETIC DEMO" }).waitFor();
    assert.equal(await page.locator(".panel").count(), 4);
    assert.deepEqual(await inspectLayout(page, viewport), []);

    if (viewport.name === "surface") {
      await page.locator(".tm-settings").click();
      assert.equal(await page.locator("#deepseek-api-key").isDisabled(), true);
      assert.equal(await page.locator("#deepseek-api-key").inputValue(), "");
      await page.keyboard.press("Escape");
      await page.locator(".settings-dialog").waitFor({ state: "detached" });
    }

    const refresh = page.locator(".tm-refresh");
    await refresh.click();
    await page.evaluate(() => window.__DASHBOARD_TEST__.completeRefresh());
    await page.locator(".tm-refresh:not(:disabled)").waitFor();

    if (viewport.name === "surface") {
      await page.screenshot({ path: join(artifactDir, "judge-demo.png"), fullPage: true });
    }
    await context.close();
  }
}

async function captureReadmeScreenshots(browser) {
  const twoSide = {
    ...baseSummary,
    enabledProviders: {
      codex: false,
      claude: false,
      deepseek: false,
      grok: true,
      cursor: true,
      antigravity: false,
    },
  };
  const allSix = {
    ...baseSummary,
    enabledProviders: {
      codex: true,
      claude: true,
      deepseek: true,
      grok: true,
      cursor: true,
      antigravity: true,
    },
  };

  // README fixtures: a switched X seat (one X card) plus OpenCode Go.
  const readmeServices = structuredClone(baseSummary.services);
  Object.assign(readmeServices.grok, {
    unified: true,
    plan: "Super",
    productUsage: [
      { label: "CHAT", percent: 14 },
      { label: "BOT", percent: 6 },
      { label: "BUILD", percent: 16 },
    ],
  });
  const readmeFour = {
    ...baseSummary,
    services: readmeServices,
    enabledProviders: {
      codex: true,
      claude: true,
      deepseek: false,
      grok: true,
      cursor: true,
      antigravity: false,
      opencodego: true,
    },
  };
  const readmeSix = {
    ...readmeFour,
    enabledProviders: { ...readmeFour.enabledProviders, deepseek: true, antigravity: true },
  };

  async function openShot(summary, { width, height, skin }) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const page = await context.newPage();
    await installTauriMock(page, summary, "normal", false, false, skin);
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    await page.locator(".panel").first().waitFor();
    await page.locator(`.dashboard[data-art="${skin}"]`).waitFor();
    return { context, page };
  }

  await mkdir(readmeAssetDir, { recursive: true });

  {
    const { context, page } = await openShot(twoSide, { width: 1600, height: 900, skin: "ip" });
    assert.equal(await page.locator(".panel").count(), 2);
    await assertTwoPanelSide(page);
    await page.locator('.panel-grok[data-meter="bar"][data-ip-layout="split"]').waitFor();
    await page.locator('.panel-cursor[data-meter="bar"][data-ip-layout="split"]').waitFor();
    assert.equal(await page.locator(".panel-grok").getAttribute("data-meter"), "bar");
    assert.equal(await page.locator(".panel-cursor").getAttribute("data-meter"), "bar");
    assert.deepEqual(await inspectLayout(page, { width: 1600, height: 900 }), []);
    await page.screenshot({ path: join(artifactDir, "two-panel-side.png"), scale: "css" });
    await context.close();
  }

  {
    // README hero: 2x2 landscape cards with corner-emerging characters.
    const { context, page } = await openShot(readmeFour, { width: 1600, height: 900, skin: "ip" });
    assert.equal(await page.locator(".panel").count(), 4);
    await assertFourPanelGrid(page);
    const meters = await page.locator(".panel").evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-meter")),
    );
    assert.ok(meters.every((meter) => meter === "bar"), `expected four bar cards, got ${meters}`);
    assert.equal(await page.locator(".panel-cursor").count(), 0);
    assert.equal(await page.locator(".ip-portrait[data-corner-art='true']").count(), 4);
    assert.deepEqual(await inspectLayout(page, { width: 1600, height: 900 }), []);
    await page.screenshot({ path: join(readmeAssetDir, "dashboard.png") });
    await context.close();
  }

  {
    const threeT = {
      ...baseSummary,
      enabledProviders: {
        codex: true,
        claude: true,
        deepseek: true,
        grok: false,
        cursor: false,
        antigravity: false,
      },
    };
    const { context, page } = await openShot(threeT, { width: 1600, height: 900, skin: "ip" });
    assert.equal(await page.locator(".panel").count(), 3);
    await assertThreePanelT(page);
    assert.deepEqual(await inspectLayout(page, { width: 1600, height: 900 }), []);
    await page.screenshot({ path: join(artifactDir, "three-panel-t.png"), scale: "css" });
    await context.close();
  }

  {
    const { context, page } = await openShot(readmeSix, { width: 1600, height: 1000, skin: "ip" });
    assert.equal(await page.locator(".panel").count(), 6);
    await page.locator(".panel-opencodego").waitFor();
    const meters = await page.locator(".panel").evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-meter")),
    );
    assert.equal(meters.length, 6);
    assert.ok(
      meters.every((meter) => meter === "ring"),
      `expected six IP rings, got ${meters.join(",")}`,
    );
    assert.deepEqual(await inspectLayout(page, { width: 1600, height: 1000 }), []);
    await page.screenshot({ path: join(readmeAssetDir, "dashboard-six-rings.png") });
    await context.close();
  }

  {
    const { context, page } = await openShot(readmeSix, { width: 1600, height: 1000, skin: "ring" });
    assert.equal(await page.locator(".panel").count(), 6);
    await page.locator(".panel-opencodego").waitFor();
    assert.equal(await page.locator(".panel-mascot").count(), 0);
    assert.ok((await page.locator(".ip-bars").count()) >= 6);
    assert.deepEqual(await inspectLayout(page, { width: 1600, height: 1000 }), []);
    await page.screenshot({ path: join(readmeAssetDir, "dashboard-eva.png") });
    await context.close();
  }

  {
    // OpenCode Go joins as a seventh provider. With a unified X pool the
    // board is six cards; an unswitched seat with every toggle on is seven.
    const xPool = structuredClone(allSix);
    xPool.enabledProviders.opencodego = true;
    Object.assign(xPool.services.grok, {
      unified: true,
      productUsage: [
        { label: "CHAT", percent: 12 },
        { label: "BUILD", percent: 20 },
      ],
    });
    const legacySeven = structuredClone(allSix);
    legacySeven.enabledProviders.opencodego = true;
    // The Surface setup: X seat, no Codex, so five cards in the five-fill grid.
    const surfaceFive = structuredClone(xPool);
    surfaceFive.enabledProviders.codex = false;
    surfaceFive.services.antigravity.plan = "Google AI Pro";
    for (const [name, summary, expected, width, height, skin] of [
      ["x-six-ip", xPool, 6, 1600, 1000, "ip"],
      ["x-five-surface", surfaceFive, 5, 1368, 912, "ip"],
      ["x-five-full-hd", surfaceFive, 5, 1600, 900, "ip"],
      ["x-six-eva", xPool, 6, 1368, 912, "ring"],
      ["seven-ip", legacySeven, 7, 1600, 1000, "ip"],
      ["seven-eva", legacySeven, 7, 1600, 900, "ring"],
      ["seven-portrait", legacySeven, 7, 912, 1368, "ip"],
    ]) {
      const { context, page } = await openShot(summary, { width, height, skin });
      assert.equal(await page.locator(".panel").count(), expected, name);
      await page.locator(".panel-opencodego").waitFor();
      assert.equal(
        (await page.locator(".panel-opencodego .panel-title").textContent())?.trim(),
        "OPENCODE GO",
      );
      if (expected === 6) assert.equal(await page.locator(".panel-cursor").count(), 0, name);
      assert.deepEqual(await inspectLayout(page, { width, height }), [], name);
      await page.screenshot({ path: join(artifactDir, `opencodego-${name}.png`), scale: "css" });
      await context.close();
    }
  }

  {
    // Four-window cards (Antigravity with its Claude group, Cursor's breakdown)
    // must stay between the EVA panel header and status footer.
    const fourWindows = structuredClone(allSix);
    Object.assign(fourWindows.services.antigravity, {
      claudeFiveHourPercent: 40,
      claudeSevenDayPercent: 12,
      claudeFiveHourResetLocal: "08-19 14:20",
      claudeSevenDayResetLocal: "08-20 11:59",
      extraGroups: [
        {
          label: "CARBON",
          sevenDayPercent: 14,
          sevenDayResetLocal: "08-23 10:13",
        },
      ],
    });
    const fourCards = {
      ...fourWindows,
      enabledProviders: {
        codex: true,
        claude: true,
        deepseek: false,
        grok: false,
        cursor: false,
        antigravity: true,
      },
    };
    for (const [name, summary, width, height] of [
      ["six", fourWindows, 1368, 912],
      ["six", fourWindows, 1600, 900],
      ["four", fourCards, 1600, 900],
      ["four", fourCards, 1368, 912],
    ]) {
      const { context, page } = await openShot(summary, { width, height, skin: "ring" });
      const overlaps = await page.locator(".panel").evaluateAll((panels) =>
        panels.flatMap((panel) => {
          const head = panel.querySelector(".panel-head")?.getBoundingClientRect();
          const foot = panel.querySelector(".panel-status")?.getBoundingClientRect();
          return Array.from(panel.querySelectorAll(".ip-bar")).flatMap((bar) => {
            const rect = bar.getBoundingClientRect();
            const issues = [];
            if (head && rect.top < head.bottom - 0.5) {
              issues.push(`${panel.className} ${bar.dataset.window} under header`);
            }
            if (foot && rect.bottom > foot.top + 0.5) {
              issues.push(`${panel.className} ${bar.dataset.window} under footer`);
            }
            return issues;
          });
        }),
      );
      assert.deepEqual(overlaps, [], `EVA four-window ${name} ${width}x${height}`);
      for (const [variant, expectedBars] of name === "four" ? [["five", 5], ["four", 4]] : []) {
        // The IP bar card fits Antigravity's grouped windows (Gemini,
        // Claude/GPT, Argon) between its title and its bottom edge, also when
        // a group reports a single window.
        const variantSummary = structuredClone(summary);
        if (variant === "four") delete variantSummary.services.antigravity.claudeFiveHourPercent;
        const shot = await openShot(variantSummary, { width, height, skin: "ip" });
        const ag = shot.page.locator('.panel-antigravity[data-meter="bar"]');
        await ag.waitFor();
        const fit = await ag.evaluate((panel) => {
          const box = panel.getBoundingClientRect();
          const title = panel.querySelector(".panel-title").getBoundingClientRect();
          const peak = panel.querySelector(".ip-bars-peak").getBoundingClientRect();
          const bars = Array.from(panel.querySelectorAll(".ip-bar")).map((bar) => bar.getBoundingClientRect());
          return {
            peakClearsTitle: peak.top >= title.bottom - 0.5,
            barsInside: bars.every((bar) => bar.bottom <= box.bottom + 0.5),
            count: bars.length,
          };
        });
        assert.deepEqual(
          fit,
          { peakClearsTitle: true, barsInside: true, count: expectedBars },
          `IP Antigravity ${variant} windows ${width}x${height}`,
        );
        await shot.page.screenshot({
          path: join(artifactDir, `ip-argon-${variant}-${width}x${height}.png`),
        });
        await shot.context.close();
      }
      if (name === "six" && width === 1368) {
        // Same data with Grok signed out: the X toggle keeps only Cursor.
        const cursorOnly = structuredClone(summary);
        cursorOnly.services.grok.status = "GROK LOGIN REQUIRED";
        const shot = await openShot(cursorOnly, { width, height, skin: "ip" });
        assert.equal(await shot.page.locator(".panel-grok").count(), 0);
        assert.equal(await shot.page.locator(".panel").count(), 5);
        const mascot = await shot.page.locator(".panel-cursor .panel-mascot").first().getAttribute("src");
        assert.match(mascot ?? "", /grok-/, "unswitched Cursor card wears the X mascot");
        await shot.context.close();
      }
      await page.screenshot({
        path: join(artifactDir, `eva-four-window-${name}-${width}x${height}.png`),
        scale: "css",
      });
      await context.close();
    }
  }

  const mascotDir = join(readmeAssetDir, "mascots-ip");
  await mkdir(mascotDir, { recursive: true });
  for (const kind of ["codex", "claude", "deepseek", "grok", "antigravity", "opencodego"]) {
    await copyFile(
      join(root, "src", "assets", "mascots-ip", `${kind}-idle.webp`),
      join(mascotDir, `${kind}-idle.webp`),
    );
  }
}

async function launchTestBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    if (process.platform === "win32") {
      return chromium.launch({ channel: "msedge", headless: true });
    }
    if (process.platform === "darwin") {
      return chromium.launch({ channel: "chrome", headless: true });
    }
    throw error;
  }
}

await mkdir(artifactDir, { recursive: true });
await mkdir(readmeAssetDir, { recursive: true });
const server = startServer();
let browser;

try {
  await waitForServer(server);
  browser = await launchTestBrowser();

  for (const [stateName, summary] of Object.entries(summaries)) {
    for (const viewport of viewports) {
      await checkScenario(browser, stateName, summary, viewport);
      process.stdout.write(`PASS ${stateName.padEnd(10)} ${viewport.width}x${viewport.height}\n`);
    }
  }
  await checkProviderSelection(browser);
  process.stdout.write(`PASS provider selection and 0/1/2/3/4-panel layouts\n`);
  await checkEvaFiveHero(browser);
  process.stdout.write("PASS EVA five-panel meter and status layout\n");
  await checkCursorPanel(browser);
  process.stdout.write(`PASS Cursor panel meters and 5-panel layout\n`);
  await checkAntigravityPanel(browser);
  process.stdout.write(`PASS Antigravity Gemini meters and 6-panel layout\n`);
  await checkXSubscription(browser);
  process.stdout.write(`PASS X Subscription pool and Antigravity Claude group\n`);
  await checkMascotMoods(browser);
  process.stdout.write(`PASS Q-version mascot moods follow usage and auth\n`);
  await checkSettingsTransactions(browser);
  process.stdout.write(`PASS transactional settings, CLI override, focus, and save failures\n`);
  await checkDeepSeekKeySettings(browser);
  process.stdout.write(`PASS direct DeepSeek key settings and redacted test telemetry\n`);
  await checkAuthStatusChips(browser);
  process.stdout.write(`PASS provider auth-status chip mapping\n`);
  await checkRateLimitStatusChips(browser);
  process.stdout.write(`PASS rate-limit status overrides stale freshness\n`);
  await checkFullscreenThreePanelT(browser);
  process.stdout.write(`PASS fullscreen three-panel T layout across Surface/Full HD sizes\n`);
  await checkUsageVariants(browser);
  process.stdout.write(`PASS dynamic Codex and Claude usage-window variants\n`);
  await checkLowPowerMode(browser);
  process.stdout.write(`PASS low-power motion, compositing, clock, and persistence behavior\n`);
  await checkArtSkin(browser);
  process.stdout.write(`PASS art-skin ring/ip toggle, mascot pack, and persistence\n`);
  await checkIpPlanCards(browser);
  process.stdout.write(`PASS IP large/small cards across subscription plans\n`);
  await checkJudgeDemo(browser);
  process.stdout.write(`PASS isolated judge demo across Surface/compact/Snap layouts\n`);
  await checkKeyboardAndScreensaver(browser);
  process.stdout.write(`PASS keyboard and screensaver input\n`);
  await captureReadmeScreenshots(browser);
  process.stdout.write(`PASS README synthetic screenshots\nScreenshots: ${artifactDir}\n`);
} finally {
  await browser?.close();
  if (server.exitCode === null) server.kill("SIGTERM");
}
