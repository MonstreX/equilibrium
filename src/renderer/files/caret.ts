import { type Change, rowStart } from "./rows";

/** The field of the editor has the size of its text and is moved by the element around it. */
export interface Surface {
  field: HTMLTextAreaElement;
  /** The same text with colours; a very large file has none. */
  look: HTMLElement | null;
}

const scrollerOf = (field: HTMLElement) => field.closest(".file-view__content");
const NEAR = 40;

/** The end of the selection that moves with the keys. */
export const caretOf = ({ selectionStart, selectionEnd, selectionDirection }: HTMLTextAreaElement): number =>
  selectionDirection === "backward" ? selectionStart : selectionEnd;

/** A part of the coloured text: only there the browser can tell where a letter is. */
export function rangeOf(look: HTMLElement, text: string, from: number, to: number): Range | null {
  const start = rowStart(text, from);
  let row = 0;
  for (let place = text.indexOf("\n"); place >= 0 && place < start; place = text.indexOf("\n", place + 1)) row++;
  return rangeInRow(look.children[row], from - start, to - start);
}

export function rangeInRow(row: Element | undefined, from: number, to: number): Range | null {
  if (!row) return null;
  const range = document.createRange();
  const texts = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let passed = 0;
  let begun = false;
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!begun && from <= passed + length) {
      range.setStart(node, from - passed);
      begun = true;
    }
    if (begun && to <= passed + length) {
      range.setEnd(node, to - passed);
      return range;
    }
    passed += length;
  }
  return null;
}

function boxOf({ field, look }: Surface, place: number) {
  const box = look && rangeOf(look, field.value, place, place)?.getBoundingClientRect();
  if (box?.height) return box;
  // All rows of a large file are equally high, unless they are wrapped.
  const { top, left, height } = field.getBoundingClientRect();
  const rows = field.value.split("\n").length;
  const row = field.value.slice(0, place).split("\n").length;
  return { top: top + (height * (row - 1)) / rows, bottom: top + (height * row) / rows, left };
}

/** Moves the text so that the caret, or another place, can be seen. */
export function reveal(surface: Surface, place = caretOf(surface.field), centre = false): void {
  const scroller = scrollerOf(surface.field);
  if (!scroller) return;
  const { top, bottom, left } = boxOf(surface, place);
  const view = scroller.getBoundingClientRect();
  if (centre && (top < view.top + NEAR || bottom > view.top + scroller.clientHeight)) {
    scroller.scrollTop += top - view.top - scroller.clientHeight / 2;
  } else if (top < view.top) scroller.scrollTop += top - view.top;
  else if (bottom > view.top + scroller.clientHeight) {
    scroller.scrollTop += bottom - view.top - scroller.clientHeight;
  }
  // The numbers of the rows stand before the text.
  const edge = Number.parseFloat(getComputedStyle(surface.field).paddingInlineStart);
  const right = view.left + scroller.clientWidth - NEAR;
  if (left < view.left + edge) scroller.scrollLeft += left - view.left - edge;
  else if (left > right) scroller.scrollLeft += left - right;
}

/** Puts a change into the field as if it had been typed, so that Ctrl+Z takes it back. */
export function apply(surface: Surface, { text, from, to, select }: Change): void {
  const { field } = surface;
  const scroller = scrollerOf(field);
  const [top, left] = [scroller?.scrollTop ?? 0, scroller?.scrollLeft ?? 0];
  const { selectionDirection } = field;
  // The browser types where the focus is, and that may be the field for the new text.
  const { activeElement } = document;
  field.focus({ preventScroll: true });
  field.setSelectionRange(from, to);
  if (text) document.execCommand("insertText", false, text);
  else if (to > from) document.execCommand("delete");
  if (activeElement !== field && activeElement instanceof HTMLElement) activeElement.focus();
  if (!select) return;
  field.setSelectionRange(...select, selectionDirection);
  // The browser has gone to the end of what it has put in; the user has not. The new text is drawn a moment later.
  scroller?.scrollTo(left, top);
  requestAnimationFrame(() => reveal(surface));
}

function moveTo(surface: Surface, place: number, anchor: number): void {
  const direction = place < anchor ? "backward" : "forward";
  surface.field.setSelectionRange(Math.min(place, anchor), Math.max(place, anchor), direction);
  reveal(surface);
}

const anchorOf = ({ selectionStart, selectionEnd, selectionDirection }: HTMLTextAreaElement) =>
  selectionDirection === "backward" ? selectionEnd : selectionStart;

/** Home goes to the first letter of the row, and from there to its very start. */
export function goHome(surface: Surface, extend: boolean): void {
  const { field } = surface;
  const [anchor, before] = [anchorOf(field), caretOf(field)];
  // A row may be wrapped: only the browser knows where the shown part of it begins.
  window.getSelection()?.modify(extend ? "extend" : "move", "backward", "lineboundary");
  let place = caretOf(field);
  if (place === rowStart(field.value, place)) {
    const letter = place + (field.value.slice(place).match(/^[ \t]*/)?.[0].length ?? 0);
    if (before !== letter) place = letter;
  }
  moveTo(surface, place, extend ? anchor : place);
}

/** The field is as high as its text, so the browser would take all of it for one page. */
export function goPage(surface: Surface, down: boolean, extend: boolean): void {
  const { field } = surface;
  const scroller = scrollerOf(field);
  if (!scroller) return;
  const rows = Math.max(1, Math.floor(scroller.clientHeight / rowHeight(field)) - 1);
  const selection = window.getSelection();
  for (let row = 0; row < rows; row++) {
    selection?.modify(extend ? "extend" : "move", down ? "forward" : "backward", "line");
  }
  scroller.scrollTop += (down ? 1 : -1) * rows * rowHeight(field);
  reveal(surface);
}

const rowHeight = (field: HTMLElement) => Number.parseFloat(getComputedStyle(field).lineHeight);

export function scrollRow({ field }: Surface, down: boolean): void {
  scrollerOf(field)?.scrollBy(0, (down ? 1 : -1) * rowHeight(field));
}
