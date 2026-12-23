import type { SupportedLanguage } from '../../core/types';
import type {
  PanelPlacement,
  StaticGeoSettings,
  ThemePreference,
  UiScale,
} from '../../extension/storage';
import { LANGUAGE_LABELS } from '../../i18n';
import type { UiLanguageSetting, UiMessages } from '../../i18n/types';

interface SettingsModalProps {
  settings: StaticGeoSettings;
  messages: UiMessages;
  onUpdate: (patch: Partial<StaticGeoSettings>) => void;
  onClose: () => void;
}

const LANGS: SupportedLanguage[] = ['en', 'es', 'fr', 'de', 'it', 'pt'];

export function SettingsModal({ settings, messages, onUpdate, onClose }: SettingsModalProps) {
  const s = messages.settingsModal;

  return (
    <div class="sg-modal-backdrop" onClick={onClose}>
      <div class="sg-modal" onClick={(e) => e.stopPropagation()}>
        <div class="sg-card-title" style={{ marginBottom: '14px' }}>
          <span>{s.title}</span>
          <button class="sg-btn sg-btn-sm" type="button" onClick={onClose}>
            {s.close}
          </button>
        </div>

        {/* Placement */}
        <div class="sg-field">
          <label>{s.placementLabel}</label>
          <p class="sg-field-desc">{s.placementDesc}</p>
          <div class="sg-seg">
            {(
              [
                ['side', s.placementSide],
                ['right', s.placementRight],
                ['bottom', s.placementBottom],
              ] as Array<[PanelPlacement, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                class={`sg-seg-btn ${settings.placement === val ? 'active' : ''}`}
                onClick={() => onUpdate({ placement: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Right Panel Default Width */}
        <div class="sg-field">
          <label>
            {s.drawerWidthLabel}: {settings.drawerWidthPct}%
          </label>
          <input
            class="sg-range"
            type="range"
            min={25}
            max={88}
            step={1}
            value={settings.drawerWidthPct}
            onInput={(e) =>
              onUpdate({ drawerWidthPct: Number((e.target as HTMLInputElement).value) })
            }
          />
        </div>

        {/* Bottom Panel Default Height */}
        <div class="sg-field">
          <label>
            {s.drawerHeightLabel}: {settings.drawerHeightPct}%
          </label>
          <input
            class="sg-range"
            type="range"
            min={25}
            max={88}
            step={1}
            value={settings.drawerHeightPct}
            onInput={(e) =>
              onUpdate({ drawerHeightPct: Number((e.target as HTMLInputElement).value) })
            }
          />
        </div>

        {/* UI Scale */}
        <div class="sg-field">
          <label>{s.uiScaleLabel}</label>
          <div class="sg-seg">
            {(
              [
                ['compact', s.scaleCompact],
                ['normal', s.scaleNormal],
                ['large', s.scaleLarge],
              ] as Array<[UiScale, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                class={`sg-seg-btn ${settings.uiScale === val ? 'active' : ''}`}
                onClick={() => onUpdate({ uiScale: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* UI Language */}
        <div class="sg-field">
          <label>{s.languageLabel}</label>
          <select
            class="sg-select"
            value={settings.language}
            onChange={(e) =>
              onUpdate({ language: (e.target as HTMLSelectElement).value as UiLanguageSetting })
            }
          >
            <option value="auto">{s.languageAuto}</option>
            {LANGS.map((code) => (
              <option key={code} value={code}>
                {LANGUAGE_LABELS[code]} ({code.toUpperCase()})
              </option>
            ))}
          </select>
        </div>

        {/* Theme */}
        <div class="sg-field">
          <label>{s.themeLabel}</label>
          <div class="sg-seg">
            {(
              [
                ['auto', s.themeAuto],
                ['light', s.themeLight],
                ['dark', s.themeDark],
              ] as Array<[ThemePreference, string]>
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                class={`sg-seg-btn ${settings.theme === val ? 'active' : ''}`}
                onClick={() => onUpdate({ theme: val })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div class="sg-rec-box" style={{ fontSize: '0.84em', marginBottom: '8px' }}>
          {s.devtoolsHint}
        </div>
        <div style={{ fontSize: '0.8em', color: 'var(--sg-text-muted)' }}>{s.privacyNote}</div>
      </div>
    </div>
  );
}
