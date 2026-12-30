import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import he from './locales/he.json';

export const LANGUAGE_STORAGE_KEY = 'openshelf_lang';
export type SupportedLanguage = 'en' | 'he';

function detectInitialLanguage(): SupportedLanguage {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === 'en' || saved === 'he') {
      return saved;
    }
  } catch {
    // Ignore storage access issues
  }

  if (typeof navigator !== 'undefined') {
    const browserLang = navigator.language?.toLowerCase() ?? '';
    if (browserLang.startsWith('he') || browserLang.startsWith('iw')) {
      return 'he';
    }
  }

  return 'en';
}

export function applyDocumentLanguage(lng: string): void {
  const normalized: SupportedLanguage = lng.startsWith('he') ? 'he' : 'en';
  const dir = normalized === 'he' ? 'rtl' : 'ltr';

  if (typeof document !== 'undefined') {
    document.documentElement.lang = normalized;
    document.documentElement.dir = dir;
    document.title = i18n.t('app.documentTitle', { lng: normalized });
  }

  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage access issues
  }
}

const initialLanguage = detectInitialLanguage();

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    he: { translation: he },
  },
  lng: initialLanguage,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

applyDocumentLanguage(initialLanguage);

i18n.on('languageChanged', (lng) => {
  applyDocumentLanguage(lng);
});

export default i18n;
