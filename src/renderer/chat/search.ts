import { findAll } from "../files/find";

/** A part of the text as it stands in the page. */
export interface Piece {
  text: string;
  /** Words of different blocks do not make one word. */
  block: unknown;
}

interface Place {
  piece: number;
  offset: number;
}

const evenSpaces = (text: string) => text.replace(/\s/g, " ");

/** Where the text is found, also when it goes over several pieces of one block, such as `**bold** words`. */
export function matchesIn(pieces: Piece[], wanted: string): { from: Place; to: Place }[] {
  const starts: number[] = [];
  let whole = "";
  for (const [index, { text, block }] of pieces.entries()) {
    if (index > 0 && block !== pieces[index - 1].block) whole += "\n";
    starts.push(whole.length);
    whole += evenSpaces(text);
  }
  let piece = 0;
  const pieceAt = (place: number) => {
    while (piece + 1 < starts.length && starts[piece + 1] <= place) piece++;
    return { piece, offset: place - starts[piece] };
  };
  return findAll(whole, evenSpaces(wanted), false).map((start) => {
    const from = pieceAt(start);
    // The end belongs to the piece with the last letter, not to the one after it.
    const last = pieceAt(start + wanted.length - 1);
    return { from, to: { piece: last.piece, offset: last.offset + 1 } };
  });
}

/** A match in the page. Ranges are made of the few that are shown: the browser has to follow every one of them. */
export interface Match {
  from: Text;
  start: number;
  to: Text;
  end: number;
}

function rangeOf({ from, start, to, end }: Match): Range {
  const range = document.createRange();
  // The page may have changed since the search, which is repeated a moment later.
  range.setStart(from, Math.min(start, from.length));
  range.setEnd(to, Math.min(end, to.length));
  return range;
}

/** Every part of a card with a name of its own stands apart. */
const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, th, td, pre, blockquote, summary, [class*='__']";

/** Searches what can be seen in the conversation, and what stands in it folded. */
export function searchIn(root: Element, wanted: string): Match[] {
  if (!wanted) return [];
  const nodes: Text[] = [];
  const pieces: Piece[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || parent.closest(".visually-hidden, .said")) continue;
    nodes.push(node);
    pieces.push({ text: node.data, block: parent.closest(BLOCK) });
  }
  return matchesIn(pieces, wanted).map(({ from, to }) => ({
    ...{ from: nodes[from.piece], start: from.offset },
    ...{ to: nodes[to.piece], end: to.offset },
  }));
}

/** The user has just read what is in view, so the search begins there: with the lowest match, or else with the first. */
export function firstOf(matches: Match[], root: Element): number {
  const { bottom } = root.getBoundingClientRect();
  const seen = matches.findLastIndex((match) => {
    const { top, height } = rangeOf(match).getBoundingClientRect();
    return height > 0 && top < bottom;
  });
  return seen < 0 && matches.length > 0 ? 0 : seen;
}

function unfold(element: Element): void {
  let folded = element.closest("details:not([open])");
  while (folded) {
    // Its own line can be seen while it is folded.
    if (element.closest("summary")?.parentElement !== folded) folded.setAttribute("open", "");
    folded = folded.parentElement?.closest("details:not([open])") ?? null;
  }
}

/** A long output and a long line of code scroll by themselves inside the conversation. */
function showInside(box: Element, range: Range): void {
  const { overflowX, overflowY } = getComputedStyle(box);
  if (!/auto|scroll/.test(overflowX + overflowY)) return;
  const [place, view] = [range.getBoundingClientRect(), box.getBoundingClientRect()];
  if (place.top < view.top || place.bottom > view.bottom) box.scrollTop += place.top - view.top - view.height / 2;
  if (place.left < view.left || place.right > view.right) box.scrollLeft += place.left - view.left - view.width / 2;
}

/** Room at the top for the search itself, which lies over the conversation. */
const TOP = 60;

export function reveal(match: Match, root: Element): void {
  const element = match.from.parentElement;
  if (!element) return;
  unfold(element);
  const range = rangeOf(match);
  for (let box: Element | null = element; box && box !== root; box = box.parentElement) showInside(box, range);
  const [place, view] = [range.getBoundingClientRect(), root.getBoundingClientRect()];
  if (place.top >= view.top + TOP && place.bottom <= view.bottom) return;
  root.scrollTop += place.top - view.top - view.height / 2;
}

/** The ones around the current match are enough, as in the editor. */
const MOST_MARKS = 1000;

/** The names of the marks: a search in a window over the page must not take away those of the page. */
export type Marks = "found" | "looked";

/** Marks the matches without a change of the page, with the colours of the search in the editor. */
export function mark(matches: Match[], current: number, name: Marks): void {
  const first = Math.max(0, current - MOST_MARKS / 2);
  const near = matches.slice(first, first + MOST_MARKS);
  const isCurrent = (_match: Match, index: number) => first + index === current;
  const others = near.filter((match, index) => !isCurrent(match, index));
  CSS.highlights.set(name, new Highlight(...others.map(rangeOf)));
  CSS.highlights.set(`${name}-current`, new Highlight(...near.filter(isCurrent).map(rangeOf)));
}

export function unmark(name: Marks): void {
  CSS.highlights.delete(name);
  CSS.highlights.delete(`${name}-current`);
}
