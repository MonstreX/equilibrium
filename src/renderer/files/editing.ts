import type { ThemedToken } from "shiki";
import { type Change, changeRows, rowStart, rowsOf, type Selection } from "./rows";

/** A text field knows only this kind of line ends; the file keeps its own ones. */
export const editorText = (text: string): string => text.replace(/\r\n?/g, "\n");

/** What the Tab key puts into the text: the same as the lines of the file begin with. */
export function indentOf(text: string): string {
  if (/^\t/m.test(text)) return "\t";
  // One space may be the edge of a comment.
  let width = 0;
  for (const [, { length }] of text.matchAll(/^( {2,})\S/gm)) width = Math.min(width || 4, length);
  return " ".repeat(width || 2);
}

/** A new line begins where the line before it does. */
export function newLine({ text, from, to }: Selection): Change {
  const start = rowStart(text, from);
  const indent = text.slice(start, from).match(/^[ \t]*/)?.[0] ?? "";
  return { text: `\n${indent}`, from, to };
}

/** How many columns one indent has; a tab is shown with four. */
const widthOf = (indent: string) => (indent === "\t" ? 4 : indent.length);

/** Moves the selected rows to the right. Within a row it moves the rest of the row, unless whole rows are asked for. */
export function indented(selection: Selection, whole = false): Change | null {
  const { text, from, to } = selection;
  const indent = indentOf(text);
  const { start, end } = rowsOf(selection);
  const isRow = to > from && from === start && to >= end;
  if (whole || isRow || text.slice(from, to).includes("\n")) {
    return changeRows(selection, (row) => (row === "" ? [row, 0] : [indent + row, indent.length]));
  }
  // Up to the next stop, so that rows stand under each other.
  const isEven = indent === "\t" || text.slice(start, from).includes("\t");
  return { text: isEven ? indent : " ".repeat(indent.length - ((from - start) % indent.length)), from, to };
}

/** Moves the rows of the selection or of the caret to the left, wherever in them the caret stands. */
export function outdented(selection: Selection): Change | null {
  const width = widthOf(indentOf(selection.text));
  return changeRows(selection, (row) => {
    if (row.startsWith("\t")) return [row.slice(1), -1];
    const spaces = row.length - row.replace(/^ +/, "").length;
    const extra = Math.min(spaces, spaces % width || width);
    return [row.slice(extra), -extra];
  });
}

/** Backspace among the spaces a row begins with takes a whole indent. */
export function unindented({ text, from, to }: Selection): Change | null {
  const before = text.slice(rowStart(text, from), from);
  if (from !== to || !/^ {2,}$/.test(before)) return null;
  const width = widthOf(indentOf(text));
  return { text: "", from: from - (before.length % width || width), to };
}

/** Lines of a text with their colours. */
export interface Coloured {
  lines: string[];
  tokens: ThemedToken[][];
}

function sharedLength(one: string, other: string): number {
  let length = 0;
  while (length < one.length && one[length] === other[length]) length++;
  return length;
}

/** The colours of a line up to the place where it has changed. */
function beforeChange(tokens: ThemedToken[], old: string, line: string): ThemedToken[] {
  const same = sharedLength(old, line);
  const start = tokens[0]?.offset ?? 0;
  const kept = tokens.filter(({ offset, content }) => offset - start + content.length <= same);
  const length = kept.reduce((sum, { content }) => sum + content.length, 0);
  return [...kept, { content: line.slice(length), offset: start + length }];
}

/** Colours for the text as it is now, until the new ones are there: what has not changed keeps its own. */
export function keepColours({ lines: old, tokens }: Coloured, lines: string[]): (ThemedToken[] | undefined)[] {
  const shorter = Math.min(old.length, lines.length);
  let start = 0;
  while (start < shorter && old[start] === lines[start]) start++;
  let end = 0;
  while (end < shorter - start && old[old.length - 1 - end] === lines[lines.length - 1 - end]) end++;
  const shift = old.length - lines.length;
  return lines.map((line, index) => {
    if (index < start) return tokens[index];
    if (index >= lines.length - end) return tokens[index + shift];
    return index < old.length - end ? beforeChange(tokens[index] ?? [], old[index], line) : undefined;
  });
}
