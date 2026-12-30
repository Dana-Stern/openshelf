import { useTranslation } from 'react-i18next';
import type { SupportedLanguage } from '../i18n';

export default function LanguageSwitcher() {
  const { i18n, t } = useTranslation();
  const currentLang: SupportedLanguage = i18n.language.startsWith('he')
    ? 'he'
    : 'en';

  function handleSelect(lang: SupportedLanguage) {
    if (lang !== currentLang) {
      void i18n.changeLanguage(lang);
    }
  }

  return (
    <div
      role="group"
      aria-label={t('language.switchLabel')}
      className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-xs font-semibold"
    >
      <button
        type="button"
        onClick={() => handleSelect('en')}
        aria-pressed={currentLang === 'en'}
        className={`rounded-md px-2 py-1 transition ${
          currentLang === 'en'
            ? 'bg-white text-indigo-700 shadow-sm'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        {t('language.english')}
      </button>
      <button
        type="button"
        onClick={() => handleSelect('he')}
        aria-pressed={currentLang === 'he'}
        className={`rounded-md px-2 py-1 transition ${
          currentLang === 'he'
            ? 'bg-white text-indigo-700 shadow-sm'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        {t('language.hebrew')}
      </button>
    </div>
  );
}
