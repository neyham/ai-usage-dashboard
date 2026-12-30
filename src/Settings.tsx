import { useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { KeyRound, RefreshCw } from "lucide-react";
import type { Preferences } from "./App";
import { ids, names, type Labels } from "./cards";
import type { UsageSummary } from "./types";

interface Props {
  t: Labels;
  prefs: Preferences;
  language: string;
  news: boolean;
  judgeDemo: boolean;
  saving: boolean;
  setSaving: (busy: boolean) => void;
  saved: (prefs: Preferences, lang: string, news: boolean) => void;
  refresh: () => void;
  isRefreshing: boolean;
  summary: UsageSummary;
}
export function Settings({
  prefs,
  t,
  judgeDemo,
  saving,
  setSaving,
  saved,
  language,
  news,
  refresh,
  isRefreshing,
  summary,
}: Props) {
  const [draft, set] = useState(prefs.enabledProviders);
  const [mode, windowed] = useState(prefs.windowMode);
  const [power, low] = useState(prefs.lowPowerMode);
  const [ticker, enableNews] = useState(news);
  const [lang, choose] = useState(language);
  const [key, edit] = useState("");
  const [clear, erase] = useState(false);
  const [failed, fail] = useState(false);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    fail(false);
    try {
      const result = await invoke<Preferences>("save_display_settings", {
        enabledProviders: ids.some((p) => !!draft[p] !== !!prefs.enabledProviders[p]) ? draft : null,
        windowMode: mode === prefs.windowMode ? null : mode,
        lowPowerMode: power === prefs.lowPowerMode ? null : power,
        deepseekApiKey: clear ? null : key.trim() || null,
        clearDeepseekApiKey: clear,
      });
      saved(result, lang, ticker);
    } catch {
      fail(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <form onSubmit={submit} className="settings">
      <fieldset disabled={saving}>
        <div className="languages" role="group" aria-labelledby="language-title">
          <h3 id="language-title">{t("界面语言", "Language")}</h3>
          {(["auto", "zh", "en"] as const).map((value) => (
            <button
              type="button"
              key={value}
              data-lang={value}
              aria-pressed={lang === value}
              onClick={() => choose(value)}
            >
              {value === "auto" ? t("跟随系统", "System") : value === "zh" ? "中文" : "English"}
            </button>
          ))}
        </div>
        <div className="actions">
          <h3>{t("显示服务", "Services")}</h3>
          <button type="button" className="link" id="refresh" disabled={isRefreshing} onClick={() => refresh()}>
            <RefreshCw size={15} />
            {isRefreshing ? t("刷新中", "Refreshing") : t("手动刷新", "Refresh now")}
          </button>
        </div>
        <div className="switches">
          {ids.map((p) => (
            <label key={p}>
              <input
                type="checkbox"
                name={p}
                checked={!!draft[p]}
                onChange={(e) => set({ ...draft, [p]: e.target.checked })}
              />
              {names[p]}
            </label>
          ))}
        </div>
        {summary.services.grok.unified && (
          <p>{t("已合并的 X 订阅共用一张额度卡。", "A unified X subscription shares one card.")}</p>
        )}
        <div className="actions">
          <label>
            <input
              name="motion"
              type="checkbox"
              checked={!power && !reduced}
              disabled={reduced}
              onChange={(e) => low(!e.target.checked)}
            />
            {reduced ? t("系统减少动态", "Reduced motion") : t("动效", "Motion")}
          </label>
          <label>
            <input
              name="fullscreen"
              type="checkbox"
              checked={mode === "fullscreen"}
              onChange={(e) => windowed(e.target.checked ? "fullscreen" : "normal")}
            />
            {t("全屏", "Fullscreen")}
          </label>
        </div>
        <p>
          {t(
            "关闭角色动效可降低刷新频率。快讯可在底栏单独暂停。",
            "Turning off motion slows refreshes. Pause the news ticker separately.",
          )}
        </p>
        <label>
          <input type="checkbox" name="news" checked={ticker} onChange={(e) => enableNews(e.target.checked)} />
          {t("AI 快讯 · AI 热报", "AI news · AITOP")}
        </label>
        <h3>{t("账户与密钥", "Accounts and keys")}</h3>
        {judgeDemo ? (
          <p>{t("演示模式不读取或保存登录信息。", "Credentials are disabled in demo mode.")}</p>
        ) : (
          <>
            <p>
              {t(
                "沿用各服务的本机登录。可在配置文件中指定账号凭据路径，保存后重启生效。",
                "Uses local sign-ins. Edit credential paths in the configuration file and restart to change accounts.",
              )}
            </p>
            <button
              type="button"
              className="link"
              onClick={() => invoke("open_account_settings").catch(() => fail(true))}
            >
              <KeyRound size={15} />
              {t("打开本地账户配置", "Open local configuration")} ↗
            </button>
            <input
              type="password"
              name="deepseek-api-key"
              aria-label="DeepSeek API key"
              placeholder={
                prefs.deepseekKeySaved
                  ? t("已有 DeepSeek 密钥，留空保留", "DeepSeek key saved · Leave blank to keep")
                  : "DeepSeek API key"
              }
              maxLength={2048}
              autoComplete="new-password"
              disabled={clear}
              value={key}
              onChange={(e) => edit(e.target.value)}
            />
            {prefs.deepseekKeySaved && (
              <label>
                <input
                  type="checkbox"
                  name="clear"
                  checked={clear}
                  onChange={(e) => {
                    erase(e.target.checked);
                    edit("");
                  }}
                />
                {t("删除已保存的密钥", "Remove saved key")}
              </label>
            )}
            <p>
              {t(
                "密钥以明文写入本机配置。也可使用环境变量 DEEPSEEK_API_KEY。",
                "Keys are stored as plain text in local config. You can use DEEPSEEK_API_KEY instead.",
              )}
            </p>
          </>
        )}
        {failed && (
          <div role="alert">{t("操作失败，请检查密钥或配置文件。", "Check the key and configuration file.")}</div>
        )}
        <button type="submit" className="confirm">
          {saving ? "…" : t("保存设置", "Save changes")}
        </button>
      </fieldset>
    </form>
  );
}
