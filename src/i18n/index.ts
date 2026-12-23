import type { SupportedLanguage } from '../core/types';
import { deMessages } from './de';
import { enMessages } from './en';
import { esMessages } from './es';
import { frMessages } from './fr';
import { itMessages } from './it';
import { ptMessages } from './pt';
import type { UiLanguageSetting, UiMessages } from './types';

export const UI_MESSAGES: Record<SupportedLanguage, UiMessages> = {
  en: enMessages,
  es: esMessages,
  fr: frMessages,
  de: deMessages,
  it: itMessages,
  pt: ptMessages,
};

export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  en: 'English',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  pt: 'Português',
};

export function resolveUiLanguage(setting: UiLanguageSetting): SupportedLanguage {
  if (setting !== 'auto' && setting in UI_MESSAGES) {
    return setting;
  }
  const browserLang =
    (typeof navigator !== 'undefined' && (navigator.language || navigator.languages?.[0])) || 'en';
  const base = browserLang.toLowerCase().split(/[-_]/)[0] as SupportedLanguage;
  return base in UI_MESSAGES ? base : 'en';
}

export function getUiMessages(setting: UiLanguageSetting): UiMessages {
  return UI_MESSAGES[resolveUiLanguage(setting)];
}
