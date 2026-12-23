import type { UiLanguageSetting } from '../i18n/types';
import { extApi } from './browser-api';

export type PanelPlacement = 'side' | 'right' | 'bottom';
export type DrawerDock = 'right' | 'bottom';
export type UiScale = 'compact' | 'normal' | 'large';
export type ThemePreference = 'auto' | 'light' | 'dark';

export interface StaticGeoSettings {
  placement: PanelPlacement;
  drawerHeightPct: number;
  drawerWidthPct: number;
  uiScale: UiScale;
  language: UiLanguageSetting;
  theme: ThemePreference;
}

export const DEFAULT_SETTINGS: StaticGeoSettings = {
  placement: 'side',
  drawerHeightPct: 45,
  drawerWidthPct: 42,
  uiScale: 'normal',
  language: 'en',
  theme: 'auto',
};

const STORAGE_KEY = 'staticgeo_settings_v1';

export async function loadSettings(): Promise<StaticGeoSettings> {
  try {
    const res = await extApi.storage.local.get(STORAGE_KEY);
    const saved = res?.[STORAGE_KEY] as Partial<StaticGeoSettings> | undefined;
    return { ...DEFAULT_SETTINGS, ...(saved || {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(
  patch: Partial<StaticGeoSettings>,
): Promise<StaticGeoSettings> {
  const current = await loadSettings();
  const next: StaticGeoSettings = { ...current, ...patch };
  try {
    await extApi.storage.local.set({ [STORAGE_KEY]: next });
  } catch {
    // ignore storage errors in non-extension previews
  }
  return next;
}
