import { Check, KeyRound, Save, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ArtSkin } from "../ipTheme";
import type { EnabledProviders, WindowMode } from "../types";

// Grok Build (formerly Cursor) and Grok share one X Subscription pool, while
// legacy Cursor Pro seats still appear automatically when signed in.
const PROVIDERS: Array<{ id: string; keys: Array<keyof EnabledProviders>; label: string; code: string }> = [
  { id: "codex", keys: ["codex"], label: "CODEX", code: "SYS-01" },
  { id: "claude", keys: ["claude"], label: "CLAUDE", code: "SYS-02" },
  { id: "deepseek", keys: ["deepseek"], label: "DEEPSEEK", code: "SYS-03" },
  { id: "x", keys: ["grok", "cursor"], label: "X · GROK BUILD", code: "SYS-04" },
  { id: "antigravity", keys: ["antigravity"], label: "ANTIGRAVITY", code: "SYS-06" },
  { id: "opencodego", keys: ["opencodego"], label: "OPENCODE GO", code: "SYS-07" },
];

const PROVIDER_KEYS = PROVIDERS.flatMap(({ keys }) => keys);

const WINDOW_MODES: Array<{ value: WindowMode; label: string; code: string }> = [
  { value: "normal", label: "WINDOWED", code: "WIN" },
  { value: "fullscreen", label: "FULLSCREEN", code: "FULL" },
];

const ART_SKINS: Array<{ value: ArtSkin; label: string; code: string }> = [
  { value: "ip", label: "IP SLABS", code: "IP" },
  { value: "ring", label: "CLASSIC EVA", code: "EVA" },
];

export function ProviderSettings({
  value,
  windowMode,
  lowPowerMode,
  artSkin,
  judgeDemo,
  deepseekKeySaved,
  onClose,
  onSave,
}: {
  value: EnabledProviders;
  /** Current effective mode; screensaver never renders this dialog. */
  windowMode: WindowMode;
  lowPowerMode: boolean;
  artSkin: ArtSkin;
  judgeDemo: boolean;
  /** Config holds a key (an environment key cannot be cleared here). */
  deepseekKeySaved: boolean;
  onClose: () => void;
  onSave: (
    value?: EnabledProviders,
    windowMode?: WindowMode,
    deepseekApiKey?: string,
    lowPowerMode?: boolean,
    artSkin?: ArtSkin,
    clearDeepseekApiKey?: boolean,
  ) => Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  const [draftWindow, setDraftWindow] = useState<WindowMode>(windowMode);
  const [windowModeTouched, setWindowModeTouched] = useState(false);
  const [draftLowPower, setDraftLowPower] = useState(lowPowerMode);
  const [lowPowerTouched, setLowPowerTouched] = useState(false);
  const [draftArtSkin, setDraftArtSkin] = useState<ArtSkin>(artSkin);
  const [artSkinTouched, setArtSkinTouched] = useState(false);
  const [deepseekApiKey, setDeepseekApiKey] = useState("");
  const [clearDeepseekKey, setClearDeepseekKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!savingRef.current) onClose();
    };
    document.addEventListener("keydown", handleEscape, true);
    return () => document.removeEventListener("keydown", handleEscape, true);
  }, [onClose]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const providersChanged = PROVIDER_KEYS.some((key) => draft[key] !== value[key]);
      const keyToSave = clearDeepseekKey ? "" : deepseekApiKey.trim();
      if (
        providersChanged ||
        windowModeTouched ||
        lowPowerTouched ||
        artSkinTouched ||
        keyToSave ||
        clearDeepseekKey
      ) {
        await onSave(
          providersChanged ? draft : undefined,
          windowModeTouched ? draftWindow : undefined,
          keyToSave || undefined,
          lowPowerTouched ? draftLowPower : undefined,
          artSkinTouched ? draftArtSkin : undefined,
          clearDeepseekKey || undefined,
        );
      }
      setDeepseekApiKey("");
      setClearDeepseekKey(false);
      onClose();
    } catch (err) {
      console.error("settings save failed", err);
      setError("SETTINGS SAVE FAILED");
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleDialogKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== "Tab") return;

    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    ).filter((element) => element.getClientRects().length > 0);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="settings-backdrop"
      onKeyDown={handleDialogKeyDown}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="provider-settings-title"
      >
        <header className="settings-head">
          <div>
            <span className="settings-kicker">HOME DISPLAY</span>
            <h2 id="provider-settings-title">DISPLAY SETTINGS</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="icon-button settings-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close settings"
            title="Close settings"
          >
            <X size={19} aria-hidden />
          </button>
        </header>

        <form onSubmit={submit}>
          <fieldset className="window-mode-options" disabled={saving}>
            <legend className="settings-section-label">WINDOW MODE</legend>
            <div className="window-mode-grid" role="radiogroup" aria-label="Window mode">
              {WINDOW_MODES.map((mode) => (
                <label
                  className={`window-mode-option${draftWindow === mode.value ? " is-selected" : ""}`}
                  key={mode.value}
                >
                  <input
                    type="radio"
                    name="windowMode"
                    value={mode.value}
                    checked={draftWindow === mode.value}
                    onClick={() => setWindowModeTouched(true)}
                    onChange={() => {
                      setDraftWindow(mode.value);
                      setWindowModeTouched(true);
                    }}
                  />
                  <span className="window-mode-check" aria-hidden>
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span className="window-mode-name">{mode.label}</span>
                  <span className="window-mode-code">{mode.code}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="window-mode-options" disabled={saving}>
            <legend className="settings-section-label">ART SKIN</legend>
            <div className="window-mode-grid" role="radiogroup" aria-label="Art skin">
              {ART_SKINS.map((skin) => (
                <label
                  className={`window-mode-option${draftArtSkin === skin.value ? " is-selected" : ""}`}
                  key={skin.value}
                >
                  <input
                    type="radio"
                    name="artSkin"
                    value={skin.value}
                    checked={draftArtSkin === skin.value}
                    onClick={() => setArtSkinTouched(true)}
                    onChange={() => {
                      setDraftArtSkin(skin.value);
                      setArtSkinTouched(true);
                    }}
                  />
                  <span className="window-mode-check" aria-hidden>
                    <Check size={14} strokeWidth={3} />
                  </span>
                  <span className="window-mode-name">{skin.label}</span>
                  <span className="window-mode-code">{skin.code}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="performance-options" disabled={saving}>
            <legend className="settings-section-label">PERFORMANCE</legend>
            <label className="provider-option performance-option">
              <input
                type="checkbox"
                name="lowPowerMode"
                checked={draftLowPower}
                onChange={(event) => {
                  setDraftLowPower(event.target.checked);
                  setLowPowerTouched(true);
                }}
              />
              <span className="provider-check" aria-hidden>
                <Check size={16} strokeWidth={3} />
              </span>
              <span className="performance-copy">
                <strong>LOW POWER MODE</strong>
                <small>NO ANIMATION · MINUTE CLOCK · 15 MIN AUTO REFRESH</small>
              </span>
              <span className="provider-code">ECO</span>
            </label>
          </fieldset>

          <fieldset className="provider-options" disabled={saving}>
            <legend className="settings-section-label">ACTIVE PROVIDERS</legend>
            <div className="provider-grid">
              {PROVIDERS.map((provider) => (
                <label className={`provider-option provider-${provider.id}`} key={provider.id}>
                  <input
                    type="checkbox"
                    checked={provider.keys.some((key) => Boolean(draft[key]))}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setDraft((current) => ({
                        ...current,
                        ...Object.fromEntries(provider.keys.map((key) => [key, checked])),
                      }));
                    }}
                  />
                  <span className="provider-check" aria-hidden>
                    <Check size={16} strokeWidth={3} />
                  </span>
                  <span className="provider-name">{provider.label}</span>
                  <span className="provider-code">{provider.code}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="credential-options" disabled={saving || judgeDemo}>
            <legend className="settings-section-label">DEEPSEEK API KEY</legend>
            <div className="credential-field">
              <div className="credential-row">
                <span className="credential-input-shell">
                  <KeyRound size={17} aria-hidden />
                  <input
                    id="deepseek-api-key"
                    name="deepseek-api-key-new"
                    type="password"
                    value={clearDeepseekKey ? "" : deepseekApiKey}
                    onChange={(event) => setDeepseekApiKey(event.target.value)}
                    disabled={clearDeepseekKey}
                    autoComplete="new-password"
                    spellCheck={false}
                    maxLength={2_048}
                    placeholder={
                      judgeDemo
                        ? "DISABLED IN SYNTHETIC DEMO"
                        : clearDeepseekKey
                          ? "SAVED KEY WILL BE REMOVED"
                          : "PASTE KEY TO REPLACE"
                    }
                    aria-label="DeepSeek API key"
                    aria-describedby="deepseek-key-help"
                  />
                </span>
                {deepseekKeySaved && !judgeDemo ? (
                  <button
                    type="button"
                    className="credential-clear"
                    aria-pressed={clearDeepseekKey}
                    onClick={() => setClearDeepseekKey((current) => !current)}
                  >
                    {clearDeepseekKey ? "UNDO" : "CLEAR"}
                  </button>
                ) : null}
              </div>
              <span id="deepseek-key-help" className="credential-help">
                {judgeDemo
                  ? "CREDENTIALS ARE NEVER SAVED IN DEMO MODE"
                  : clearDeepseekKey
                    ? "SAVED KEY IS DELETED FROM PER-USER CONFIG ON SAVE"
                    : "LEAVE BLANK TO KEEP CURRENT KEY · SAVED IN PER-USER CONFIG"}
              </span>
            </div>
          </fieldset>

          <footer className="settings-actions">
            {error && (
              <span className="settings-error" role="alert">
                {error}
              </span>
            )}
            <button type="button" className="settings-cancel" onClick={onClose} disabled={saving}>
              CANCEL
            </button>
            <button type="submit" className="settings-save" disabled={saving}>
              <Save size={16} aria-hidden />
              {saving ? "SAVING" : "SAVE"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
