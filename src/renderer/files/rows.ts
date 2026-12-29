/** A text and what is selected in it. */
export interface Selection {
  text: string;
  from: number;
  to: number;
}

/** What replaces a part of the text. The selection afterwards is `select`, otherwise the caret stands behind it. */
export interface Change extends Selection {
  select?: [number, number];
}

export const rowStart = (text: string, place: number): number =>
  place === 0 ? 0 : text.lastIndexOf("\n", place - 1) + 1;

export function rowEnd(text: string, place: number): number {
  const end = text.indexOf("\n", place);
  return end < 0 ? text.length : end;
}

/** The whole rows of a selection. One that ends at the start of a row does not hold this row. */
export function rowsOf({ text, from, to }: Selection): { start: number; end: number } {
  const last = to > from && text[to - 1] === "\n" ? to - 1 : to;
  return { start: rowStart(text, from), end: rowEnd(text, last) };
}

/** A row after a change, how far its text has moved to the right, and from which column on. */
export type NewRow = [row: string, moved: number, column?: number];

const columnAfter = (column: number, [, moved, first = 0]: NewRow) =>
  column < first ? column : Math.max(first, column + moved);

/** Changes every selected row; the same text stays selected. */
export function changeRows(selection: Selection, change: (row: string) => NewRow): Change | null {
  const { text, from, to } = selection;
  const { start, end } = rowsOf(selection);
  const old = text.slice(start, end);
  const rows = old.split("\n").map(change);
  const changed = rows.map(([row]) => row).join("\n");
  if (changed === old) return null;
  // A selection from the very start of a row goes on holding all of it.
  const first = from === start && to > from ? start : start + columnAfter(from - start, rows[0]);
  const after = start + changed.length;
  const lastRow = rows[rows.length - 1];
  const column = to - rowStart(text, end);
  const last = to > end ? after + 1 : after - lastRow[0].length + columnAfter(column, lastRow);
  return { text: changed, from: start, to: end, select: [first, Math.max(first, last)] };
}

/** Changes the places of the selected rows and the one before or after them. */
export function movedRows(selection: Selection, down: boolean): Change | null {
  const { text, from, to } = selection;
  const { start, end } = rowsOf(selection);
  if (down ? end === text.length : start === 0) return null;
  const rows = text.slice(start, end);
  if (down) {
    const next = text.slice(end + 1, rowEnd(text, end + 1));
    const by = next.length + 1;
    // Behind the last row there is no place for the end of the selection.
    const select: [number, number] = [from + by, Math.min(to + by, text.length)];
    return { text: `${next}\n${rows}`, from: start, to: end + by, select };
  }
  const before = rowStart(text, start - 1);
  const by = start - before;
  return { text: `${rows}\n${text.slice(before, start - 1)}`, from: before, to: end, select: [from - by, to - by] };
}

/** Puts the selected rows there once more; the lower or the upper ones are selected then. */
export function copiedRows(selection: Selection, down: boolean): Change {
  const { text, from, to } = selection;
  const { start, end } = rowsOf(selection);
  const rows = text.slice(start, end);
  const by = down ? rows.length + 1 : 0;
  return { text: `${rows}\n`, from: start, to: start, select: [from + by, to + by] };
}

/** Takes the selected rows away; the caret keeps its column. */
export function deletedRows(selection: Selection): Change {
  const { text, from } = selection;
  const { start, end } = rowsOf(selection);
  const column = from - start;
  if (end < text.length) {
    const caret = start + Math.min(column, rowEnd(text, end + 1) - end - 1);
    return { text: "", from: start, to: end + 1, select: [caret, caret] };
  }
  if (start === 0) return { text: "", from: 0, to: end };
  const above = rowStart(text, start - 1);
  const caret = Math.min(above + column, start - 1);
  return { text: "", from: start - 1, to: end, select: [caret, caret] };
}

const indentAt = (text: string, start: number) => text.slice(start).match(/^[ \t]*/)?.[0] ?? "";

/** An empty row under or over the selected ones, with their indent. */
export function openedRow(selection: Selection, below: boolean): Change {
  const { text } = selection;
  const { start, end } = rowsOf(selection);
  if (below) return { text: `\n${indentAt(text, rowStart(text, end))}`, from: end, to: end };
  const indent = indentAt(text, start);
  const caret = start + indent.length;
  return { text: `${indent}\n`, from: start, to: start, select: [caret, caret] };
}

/** Selects whole rows, and one more every time. */
export function selectedRows(selection: Selection): Change {
  const { text, from, to } = selection;
  const end = Math.min(text.length, rowEnd(text, to) + 1);
  return { text: "", from, to: from, select: [rowStart(text, from), end] };
}
