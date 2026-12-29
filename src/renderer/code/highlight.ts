import { useEffect, useState } from "react";
import type { BundledLanguage, BundledTheme, GrammarState, HighlighterGeneric, ThemedToken } from "shiki";

type Highlighter = HighlighterGeneric<BundledLanguage, BundledTheme>;

/** A longer text stays plain: drawing so many coloured pieces would stop the window. */
export const MAX_COLOURED = 200_000;
/** A long text is coloured in parts, and between them the window goes on. */
const PART = 10_000;

let highlighter: Promise<Highlighter> | undefined;

async function load(): Promise<Highlighter> {
  const [{ createHighlighter }, { createJavaScriptRegexEngine }] = await Promise.all([
    import("shiki"),
    import("shiki/engine/javascript"),
  ]);
  return createHighlighter({ themes: [], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
}

/** Whole lines, about `PART` characters in each piece. */
export function partsOf(code: string): string[] {
  const parts: string[] = [];
  let start = 0;
  while (code.length - start > PART) {
    const end = code.indexOf("\n", start + PART);
    if (end < 0) break;
    parts.push(code.slice(start, end));
    start = end + 1;
  }
  return [...parts, code.slice(start)];
}

/** Colours a text; `null` if it has no known language or is not wanted any more. */
export async function colour(
  code: string,
  language: string,
  theme: string,
  isWanted: () => boolean,
): Promise<ThemedToken[][] | null> {
  highlighter ??= load();
  const { bundledLanguages, bundledLanguagesAlias } = await import("shiki");
  if (!(language in bundledLanguages) && !(language in bundledLanguagesAlias)) return null;
  const ready = await highlighter;
  await Promise.all([ready.loadLanguage(language as BundledLanguage), ready.loadTheme(theme as BundledTheme)]);
  const options = { lang: language as BundledLanguage, theme: theme as BundledTheme };
  const lines: ThemedToken[][] = [];
  let state: GrammarState | undefined;
  for (const part of partsOf(code)) {
    if (!isWanted()) return null;
    const { tokens, grammarState } = ready.codeToTokens(part, { ...options, grammarState: state });
    for (const line of tokens) lines.push(line);
    state = grammarState;
    await new Promise((resolve) => setTimeout(resolve));
  }
  return lines;
}

/** Coloured lines, or `null` while there are none; the text is shown plain until then. */
export function useHighlight(code: string, language: string | undefined, theme: string): ThemedToken[][] | null {
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(null);
  useEffect(() => {
    let current = true;
    setTokens(null);
    if (!language || code.length > MAX_COLOURED) return;
    colour(code, language, theme, () => current).then(
      (lines) => {
        if (current) setTokens(lines);
      },
      (error) => console.warn("The code is shown without colours", error),
    );
    return () => {
      current = false;
    };
  }, [code, language, theme]);
  return tokens;
}
