import { useEffect, useMemo, useState } from "react";
import { apply, rangeInRow, reveal, type Surface } from "./caret";
import { findAll, nextMatch, replacedAll } from "./find";

/** Marking thousands of places would stop the window; the ones around the current place are enough. */
const MOST_MARKS = 1000;

interface Query {
  wanted: string;
  matchCase: boolean;
}

export interface Find extends Query {
  matches: number[];
  /** Number of the chosen match, -1 without one. */
  current: number;
  want(change: Partial<Query>): void;
  /** Takes the selected text, or the word at the caret, for the search. */
  takeSelected(): void;
  step(back: boolean): void;
  replace(by: string): void;
  replaceAll(by: string): void;
}

/** Marks what is found in the coloured text; the field itself cannot show more than its selection. */
function mark(look: HTMLElement, lines: string[], matches: number[], length: number, current: number): void {
  const first = Math.max(0, current - MOST_MARKS / 2);
  const chosen: Range[] = [];
  const others: Range[] = [];
  let row = 0;
  let start = 0;
  for (const [index, match] of matches.slice(first, first + MOST_MARKS).entries()) {
    while (start + lines[row].length < match) start += lines[row++].length + 1;
    const range = rangeInRow(look.children[row], match - start, match - start + length);
    if (range) (first + index === current ? chosen : others).push(range);
  }
  CSS.highlights.set("found", new Highlight(...others));
  CSS.highlights.set("found-current", new Highlight(...chosen));
}

function selectedWord({ value, selectionStart, selectionEnd }: HTMLTextAreaElement): string {
  if (selectionEnd > selectionStart) {
    const selected = value.slice(selectionStart, selectionEnd);
    return selected.includes("\n") ? "" : selected;
  }
  const before = value.slice(0, selectionStart).match(/[\p{L}\p{N}_]*$/u)?.[0] ?? "";
  return before + (value.slice(selectionStart).match(/^[\p{L}\p{N}_]*/u)?.[0] ?? "");
}

export function useFind(
  getSurface: () => Surface | null,
  { lines, text, colours }: { lines: string[]; text: string; colours: unknown },
  isOpen: boolean,
): Find {
  const [query, setQuery] = useState<Query>({ wanted: "", matchCase: false });
  const [place, setPlace] = useState(-1);
  const { wanted, matchCase } = query;
  const matches = useMemo(() => (isOpen ? findAll(text, wanted, matchCase) : []), [isOpen, text, wanted, matchCase]);
  const current = matches.indexOf(place);

  // New colours replace the elements that are marked, so the marks follow them.
  useEffect(() => {
    const look = getSurface()?.look;
    if (look && colours && matches.length > 0) mark(look, lines, matches, wanted.length, current);
    return () => {
      CSS.highlights.delete("found");
      CSS.highlights.delete("found-current");
    };
  }, [getSurface, lines, colours, matches, wanted, current]);

  const go = (next: Query, from: number, back: boolean) => {
    const surface = getSurface();
    if (!surface) return;
    const found = findAll(surface.field.value, next.wanted, next.matchCase);
    const match = found[nextMatch(found, from, back)] ?? -1;
    setPlace(match);
    if (match < 0) return;
    surface.field.setSelectionRange(match, match + next.wanted.length);
    requestAnimationFrame(() => reveal(surface, match, true));
  };
  const want = (change: Partial<Query>) => {
    const next = { ...query, ...change };
    setQuery(next);
    go(next, getSurface()?.field.selectionStart ?? 0, false);
  };
  const step = (back: boolean) => {
    const field = getSurface()?.field;
    if (field) go(query, back ? field.selectionStart : field.selectionEnd, back);
  };
  const replace = (by: string) => {
    const surface = getSurface();
    if (!surface) return;
    const { value, selectionStart: from, selectionEnd: to } = surface.field;
    const isMatch = to - from === wanted.length && findAll(value, wanted, matchCase).includes(from);
    if (!isMatch) return step(false);
    apply(surface, { text: by, from, to });
    go(query, from + by.length, false);
  };
  const replaceAll = (by: string) => {
    const surface = getSurface();
    const found = surface ? findAll(surface.field.value, wanted, matchCase) : [];
    if (!surface || found.length === 0) return;
    const { text: changed, from, to } = replacedAll(surface.field.value, found, wanted.length, by);
    apply(surface, { text: changed, from, to, select: [from, from] });
    setPlace(-1);
  };
  const takeSelected = () => {
    const field = getSurface()?.field;
    const word = field ? selectedWord(field) : "";
    if (word) want({ wanted: word });
  };
  return { wanted, matchCase, matches, current, want, takeSelected, step, replace, replaceAll };
}
