import type { Strings } from './en.js';
import { en } from './en.js';
import { fr } from './fr.js';
import { de } from './de.js';
import { es } from './es.js';

export type { Strings } from './en.js';
export type Language = 'en' | 'fr' | 'de' | 'es';

export const STRINGS: Record<Language, Strings> = { en, fr, de, es };

export const LANGUAGE_NAMES: Record<Language, string> = {
  en: 'English',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
};

export function detectLanguage(): Language {
  const nav = (navigator.language ?? 'en').slice(0, 2).toLowerCase();
  if (nav === 'fr' || nav === 'de' || nav === 'es') return nav;
  return 'en';
}
