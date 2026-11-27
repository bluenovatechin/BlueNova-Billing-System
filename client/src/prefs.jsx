import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import gu from './i18n/gu';

/**
 * Per-computer UI preferences: language and text size (saved in this browser).
 * The theme lives in App because a store can set its default theme.
 */
const DICTS = { gu };
const LANG_KEY = 'bluenova_lang';
const SIZE_KEY = 'bluenova_text_size';

export const TEXT_SIZES = [
  { id: 'normal', label: 'Normal', px: 15 },
  { id: 'large', label: 'Large', px: 16.5 },
  { id: 'xlarge', label: 'Extra large', px: 18 }
];
export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'gu', label: 'ગુજરાતી' }
];

const PrefsContext = createContext(null);

export function PrefsProvider({ children }) {
  const [lang, setLang] = useState(() => localStorage.getItem(LANG_KEY) || 'en');
  const [textSize, setTextSize] = useState(() => localStorage.getItem(SIZE_KEY) || 'normal');

  useEffect(() => {
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.setAttribute('lang', lang === 'gu' ? 'gu' : 'en');
  }, [lang]);

  useEffect(() => {
    localStorage.setItem(SIZE_KEY, textSize);
    const size = TEXT_SIZES.find(s => s.id === textSize) || TEXT_SIZES[0];
    document.documentElement.style.fontSize = `${size.px}px`;
  }, [textSize]);

  /**
   * t('Generate Bill') -> Gujarati when available, otherwise the English text.
   * Placeholders: t('{n} bills', { n: 4 })
   */
  const t = useCallback((text, vars) => {
    const dict = DICTS[lang];
    let out = (dict && dict[text]) || text;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
    return out;
  }, [lang]);

  const value = useMemo(() => ({ lang, setLang, textSize, setTextSize, t }), [lang, textSize, t]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs() {
  return useContext(PrefsContext);
}

/** Translation function for components. */
export function useT() {
  const ctx = useContext(PrefsContext);
  return ctx ? ctx.t : (s, vars) => {
    let out = s;
    if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
    return out;
  };
}
