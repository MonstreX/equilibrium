/** Where the text is found, as places in the whole text. */
export function findAll(text: string, wanted: string, matchCase: boolean): number[] {
  if (!wanted) return [];
  const pattern = new RegExp(wanted.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), matchCase ? "g" : "gi");
  return [...text.matchAll(pattern)].map(({ index }) => index);
}

/** The number of the next match from a place on, or of the one before it; after the last comes the first. */
export function nextMatch(matches: number[], place: number, back: boolean): number {
  if (back) {
    const before = matches.findLastIndex((match) => match < place);
    return before < 0 ? matches.length - 1 : before;
  }
  const after = matches.findIndex((match) => match >= place);
  return Math.max(0, after);
}

/** The text between the first and the last match with every match replaced: one step for Ctrl+Z. */
export function replacedAll(text: string, matches: number[], length: number, by: string) {
  const [from] = matches;
  const to = matches[matches.length - 1] + length;
  const parts = matches.map((match, index) => by + text.slice(match + length, matches[index + 1] ?? to));
  return { text: parts.join(""), from, to };
}

/** The start of a row by its number as the user counts, from 1; numbers out of the text mean its ends. */
export function rowPlace(text: string, row: number): number {
  let place = 0;
  for (let current = 1; current < row; current++) {
    const end = text.indexOf("\n", place);
    if (end < 0) return place;
    place = end + 1;
  }
  return place;
}
