import { en, type Catalog } from './en';
import { ru } from './ru';
import { zhCN } from './zh-CN';
import { interpolate } from './translate';

export type Locale = 'en' | 'ru' | 'zh-CN';
export type LanguageMode = 'system' | Locale;
export type MessageKey = keyof Catalog;

export const LOCALE_STORAGE_KEY = 'daymark.locale';
const catalogs: Record<Locale, Catalog> = { en, ru, 'zh-CN': zhCN };

export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  ru: 'Русский',
  'zh-CN': '简体中文',
};

export const LOCALE_SHORT: Record<Locale, string> = {
  en: 'EN',
  ru: 'RU',
  'zh-CN': '中文',
};

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'ru' || value === 'zh-CN';
}

export function detectLocale(): Locale {
  if (typeof navigator === 'undefined') return 'en';
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language ?? 'en'];
  for (const raw of languages) {
    const language = raw.toLowerCase();
    if (language.startsWith('zh')) return 'zh-CN';
    if (language.startsWith('ru')) return 'ru';
    if (language.startsWith('en')) return 'en';
  }
  return 'en';
}

export { interpolate } from './translate';

class I18n {
  mode: LanguageMode;
  locale: Locale;
  private listeners = new Set<() => void>();

  constructor() {
    this.mode = this.readMode();
    this.locale = this.mode === 'system' ? detectLocale() : this.mode;
    this.applyDocument();
    if (typeof window !== 'undefined') {
      window.addEventListener('languagechange', this.handleLanguageChange);
    }
  }

  get resolvedFromSystem(): Locale {
    return detectLocale();
  }

  setMode(mode: LanguageMode): void {
    this.mode = mode;
    try { localStorage.setItem(LOCALE_STORAGE_KEY, mode); } catch { /* storage can be disabled */ }
    this.locale = mode === 'system' ? detectLocale() : mode;
    this.applyDocument();
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  t(key: MessageKey, params?: Record<string, string | number>): string {
    const catalog = catalogs[this.locale] ?? catalogs.en;
    return interpolate(catalog[key] ?? en[key] ?? key, params);
  }

  private readonly handleLanguageChange = (): void => {
    if (this.mode !== 'system') return;
    this.locale = detectLocale();
    this.applyDocument();
    this.emit();
  };

  private readMode(): LanguageMode {
    try {
      const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
      if (stored === 'system') return 'system';
      if (isLocale(stored)) return stored;
    } catch { /* storage can be disabled */ }
    return 'system';
  }

  private applyDocument(): void {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = this.locale;
    document.documentElement.dataset.locale = this.locale;
    document.title = this.t('app.title');
    const description = document.querySelector('meta[name="description"]');
    if (description) description.setAttribute('content', this.t('app.description'));
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

export const i18n = new I18n();
export const t = (key: MessageKey, params?: Record<string, string | number>): string => i18n.t(key, params);
