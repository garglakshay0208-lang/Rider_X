import React from 'react';
import { useLanguage } from '../context/LanguageContext';

interface LanguageToggleProps {
  compact?: boolean;
}

export const LanguageToggle: React.FC<LanguageToggleProps> = ({ compact = false }) => {
  const { lang, setLang } = useLanguage();

  return (
    <div
      role="group"
      aria-label="Language selection"
      className="inline-flex items-center rounded-md border p-0.5 text-xs font-medium shrink-0"
      style={{ borderColor: 'var(--rx-border-subtle)' }}
    >
      <button
        type="button"
        onClick={() => setLang('en')}
        aria-pressed={lang === 'en'}
        className={`rounded transition-colors ${compact ? 'px-2 py-1' : 'px-2.5 py-1'} ${
          lang === 'en' ? 'bg-amber-400 text-slate-900 font-semibold' : 'opacity-75 hover:opacity-100'
        }`}
      >
        {compact ? 'EN' : 'English'}
      </button>
      <button
        type="button"
        onClick={() => setLang('hi')}
        aria-pressed={lang === 'hi'}
        className={`rounded transition-colors ${compact ? 'px-2 py-1' : 'px-2.5 py-1'} ${
          lang === 'hi' ? 'bg-amber-400 text-slate-900 font-semibold' : 'opacity-75 hover:opacity-100'
        }`}
      >
        हिंदी
      </button>
    </div>
  );
};
