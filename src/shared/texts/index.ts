import type { Language } from "../types";
import { en } from "./en";
import { ru } from "./ru";

/** English is the pattern: a text that is missing in another language, or has no place here, is an error of the types. */
export type Texts = typeof en;

const ALL: Record<Language, Texts> = { en, ru };

/** Each language named in itself, so that everybody finds their own. */
export const LANGUAGES: { id: Language; name: string }[] = [
  { id: "en", name: "English" },
  { id: "ru", name: "Русский" },
];

const DEFAULT: Language = "en";
let current: Language = DEFAULT;

/** The language if the app has it; a file may hold anything, also what a later version has written. */
export const knownLanguage = (value: unknown): Language => LANGUAGES.find(({ id }) => id === value)?.id ?? DEFAULT;

/** Every process of the app has its own copy of this module and follows the settings by itself. */
export function setLanguage(language: Language): void {
  current = language;
}

export const currentLanguage = (): Language => current;

/** The texts of the interface now. Not for constants of a module: those would keep the language of the start. */
export const t = (): Texts => ALL[current];

/** One text in all languages, to know again what the app has written before the language was changed. */
export const inEveryLanguage = (pick: (texts: Texts) => string): string[] => Object.values(ALL).map(pick);

/** Dates and numbers follow the language as well; each format is made only once. */
export function perLanguage<T>(make: (language: Language) => T): () => T {
  const made = new Map<Language, T>();
  return () => {
    const known = made.get(current) ?? make(current);
    made.set(current, known);
    return known;
  };
}
