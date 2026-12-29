import { useMemo } from "react";
import type { ThemedToken } from "shiki";
import { useTheme } from "../theme";
import { MAX_COLOURED, useHighlight } from "./highlight";

export interface SideLine {
  kind: "same" | "added" | "removed";
  text: string;
}

export type Colours = Map<SideLine, ThemedToken[]>;

const textOf = (lines: SideLine[]) => lines.map(({ text }) => text).join("\n");

/** Colours of a change. Each side of it is a piece of a real text, so each is coloured by itself. */
export function useSides(lines: SideLine[], language: string | undefined): { colours: Colours; tooLong: boolean } {
  const { syntax } = useTheme();
  const old = useMemo(() => lines.filter(({ kind }) => kind !== "added"), [lines]);
  const fresh = useMemo(() => lines.filter(({ kind }) => kind !== "removed"), [lines]);
  const [oldText, freshText] = useMemo(() => [textOf(old), textOf(fresh)], [old, fresh]);
  const oldTokens = useHighlight(oldText, language, syntax);
  const freshTokens = useHighlight(freshText, language, syntax);
  const colours = useMemo(() => {
    const colours: Colours = new Map();
    const add = (side: SideLine[], tokens: ThemedToken[][] | null) => {
      if (tokens) for (const [index, line] of side.entries()) colours.set(line, tokens[index]);
    };
    add(old, oldTokens);
    add(fresh, freshTokens);
    return colours;
  }, [old, fresh, oldTokens, freshTokens]);
  return { colours, tooLong: Math.max(oldText.length, freshText.length) > MAX_COLOURED };
}
