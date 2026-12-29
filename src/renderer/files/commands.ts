import type { Key } from "@shared/keys";
import { commentOf } from "../code/language";
import { indented, newLine, outdented, unindented } from "./editing";
import {
  type Change,
  changeRows,
  copiedRows,
  deletedRows,
  movedRows,
  type NewRow,
  openedRow,
  rowsOf,
  type Selection,
  selectedRows,
} from "./rows";

/** Turns the selected rows into a comment, or back if all of them are one. */
export function commented(selection: Selection, language: string | undefined): Change | null {
  const marks = commentOf(language);
  if (!marks) return null;
  const [open, close] = marks;
  const { text, from } = selection;
  const { start, end } = rowsOf(selection);
  const filled = text
    .slice(start, end)
    .split("\n")
    .filter((row) => row.trim());
  if (filled.length === 0) {
    const caret = from + open.length + 1;
    return { text: `${open} ${close && ` ${close}`}`, from, to: from, select: [caret, caret] };
  }
  const isComment = filled.every((row) => beginsWith(row.trimStart(), open) && row.trimEnd().endsWith(close));
  // Not all at once as arguments: there may be too many of them.
  const indent = filled.reduce((least, row) => Math.min(least, indentLength(row)), Number.POSITIVE_INFINITY);
  return changeRows(selection, (row) => {
    if (!row.trim()) return [row, 0];
    if (isComment) return uncommented(row, open, close);
    return [`${row.slice(0, indent)}${open} ${row.slice(indent)}${close && ` ${close}`}`, open.length + 1, indent];
  });
}

/** A mark that is a word, such as `REM`, is one in any case, but not as the beginning of another word. */
function beginsWith(row: string, mark: string): boolean {
  if (!/^\w+$/.test(mark)) return row.startsWith(mark);
  return row.slice(0, mark.length).toUpperCase() === mark.toUpperCase() && !/^\w/.test(row.slice(mark.length));
}

const indentLength = (row: string) => row.length - row.trimStart().length;

function uncommented(row: string, open: string, close: string): NewRow {
  const indent = indentLength(row);
  const inner = row.slice(indent + open.length, close ? row.trimEnd().length - close.length : undefined);
  const gap = inner.startsWith(" ") ? 1 : 0;
  const bare = close ? inner.slice(gap).replace(/ $/, "") : inner.slice(gap);
  return [row.slice(0, indent) + bare, -open.length - gap, indent];
}

type Command = (selection: Selection, language: string | undefined) => Change | null;

/** The keys of Visual Studio Code. What is not here works as in any field: the browser does it. */
const COMMANDS: Record<string, Command> = {
  Tab: (selection) => indented(selection),
  "Shift+Tab": outdented,
  "Ctrl+BracketRight": (selection) => indented(selection, true),
  "Ctrl+BracketLeft": outdented,
  Backspace: unindented,
  Enter: newLine,
  "Shift+Enter": newLine,
  "Ctrl+Enter": (selection) => openedRow(selection, true),
  "Ctrl+Shift+Enter": (selection) => openedRow(selection, false),
  "Alt+ArrowUp": (selection) => movedRows(selection, false),
  "Alt+ArrowDown": (selection) => movedRows(selection, true),
  "Shift+Alt+ArrowUp": (selection) => copiedRows(selection, false),
  "Shift+Alt+ArrowDown": (selection) => copiedRows(selection, true),
  "Ctrl+Shift+KeyK": deletedRows,
  "Ctrl+KeyL": selectedRows,
  "Ctrl+Slash": commented,
};

/** Such as `Ctrl+Shift+KeyK`: the place on the keyboard, so that it works in every layout. */
export function keyName({ code, ctrlKey, shiftKey, altKey, metaKey }: Key): string {
  if (metaKey) return "";
  const place = { NumpadEnter: "Enter", NumpadDivide: "Slash" }[code] ?? code;
  return `${ctrlKey ? "Ctrl+" : ""}${shiftKey ? "Shift+" : ""}${altKey ? "Alt+" : ""}${place}`;
}

export const commandOf = (key: string): Command | undefined =>
  Object.hasOwn(COMMANDS, key) ? COMMANDS[key] : undefined;

/** Keys that the browser itself has a good answer for when the command has nothing to do. */
export const isOptional = (key: string): boolean => key === "Backspace";
