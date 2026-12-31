import React, { createContext, useContext, useEffect, useState } from 'react';

export type LanguageId = 'en' | 'hi';

interface LanguageContextValue {
  lang: LanguageId;
  setLang: (id: LanguageId) => void;
  toggleLang: () => void;
  t: (en: string, hi: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<LanguageId>(() => {
    try {
      const saved = localStorage.getItem('riderx_lang');
      return saved === 'hi' || saved === 'en' ? saved : 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('riderx_lang', lang);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [lang]);

  const setLang = (id: LanguageId) => setLangState(id);
  const toggleLang = () => setLangState((prev) => (prev === 'en' ? 'hi' : 'en'));
  const t = (en: string, hi: string) => (lang === 'hi' ? hi : en);

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used inside LanguageProvider');
  return ctx;
}
