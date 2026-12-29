import { t } from "@shared/texts";
import { type ClipboardEvent, type KeyboardEvent, useState } from "react";
import { showNotice } from "../state";
import { apply, caretOf, goHome, goPage, reveal, type Surface, scrollRow } from "./caret";
import { commandOf, isOptional, keyName } from "./commands";
import type { Bar } from "./EditorBars";
import { editorText } from "./editing";
import { rowPlace } from "./find";
import { deletedRows, rowStart, rowsOf } from "./rows";
import type { Find } from "./useFind";

/** The row that was copied without a selection: it is put in as a whole row again. */
let copiedRow = "";

const selectionOf = ({ value, selectionStart, selectionEnd }: HTMLTextAreaElement) => ({
  text: value,
  from: selectionStart,
  to: selectionEnd,
});

/** Keys that move the caret or the text and change nothing. */
const MOVES: Record<string, (surface: Surface) => void> = {
  Home: (surface) => goHome(surface, false),
  "Shift+Home": (surface) => goHome(surface, true),
  PageUp: (surface) => goPage(surface, false, false),
  PageDown: (surface) => goPage(surface, true, false),
  "Shift+PageUp": (surface) => goPage(surface, false, true),
  "Shift+PageDown": (surface) => goPage(surface, true, true),
  "Ctrl+ArrowUp": (surface) => scrollRow(surface, false),
  "Ctrl+ArrowDown": (surface) => scrollRow(surface, true),
};

const isTab = (key: string) => key === "Tab" || key === "Shift+Tab";

interface Parts {
  getSurface(): Surface | null;
  language: string | undefined;
  find: Find;
  bar: Bar | null;
  setBar(bar: Bar | null): void;
}

/** What the keys do in the editor: the same as in Visual Studio Code. */
export function useEditorKeys({ getSurface, language, find, bar, setBar }: Parts) {
  const [tabLeaves, setTabLeaves] = useState(false);

  const close = () => {
    setBar(null);
    getSurface()?.field.focus({ preventScroll: true });
  };
  const goToRow = (row: number) => {
    const surface = getSurface();
    if (!surface) return;
    const place = rowPlace(surface.field.value, row);
    surface.field.setSelectionRange(place, place);
    reveal(surface, place, true);
  };
  const open = (kind: Bar["kind"]) => {
    if (kind !== "row" && document.activeElement === getSurface()?.field) find.takeSelected();
    setBar({ kind });
  };
  const tools: Record<string, () => void> = {
    "Ctrl+KeyF": () => open("find"),
    "Ctrl+KeyH": () => open("replace"),
    "Ctrl+KeyG": () => open("row"),
    F3: () => find.step(false),
    "Shift+F3": () => find.step(true),
    Escape: () => {
      const field = getSurface()?.field;
      if (bar) close();
      else field?.setSelectionRange(caretOf(field), caretOf(field));
    },
    "Ctrl+KeyM": () => {
      setTabLeaves(!tabLeaves);
      showNotice(tabLeaves ? t().files.tabIndents : t().files.tabLeaves);
    },
  };

  /** Keys that work in the text and in the bars over it. */
  const onToolKey = (event: KeyboardEvent) => {
    const key = keyName(event);
    if (event.nativeEvent.isComposing || !Object.hasOwn(tools, key)) return;
    event.preventDefault();
    tools[key]();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const surface = getSurface();
    if (event.nativeEvent.isComposing || !surface) return;
    const key = keyName(event);
    if (isTab(key) && tabLeaves) return;
    if (Object.hasOwn(MOVES, key)) {
      event.preventDefault();
      return MOVES[key](surface);
    }
    const command = commandOf(key);
    if (!command) return onToolKey(event);
    const change = command(selectionOf(surface.field), language);
    if (change || !isOptional(key)) event.preventDefault();
    if (change) apply(surface, change);
  };

  /** Without a selection the whole row is copied or cut. */
  const onCopy = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const surface = getSurface();
    if (!surface) return;
    const selection = selectionOf(surface.field);
    copiedRow = "";
    if (selection.from !== selection.to) return;
    event.preventDefault();
    const { start, end } = rowsOf(selection);
    copiedRow = `${selection.text.slice(start, end)}\n`;
    event.clipboardData.setData("text/plain", copiedRow);
    if (event.type === "cut") apply(surface, deletedRows(selection));
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const surface = getSurface();
    if (!surface || !copiedRow || editorText(event.clipboardData.getData("text/plain")) !== copiedRow) return;
    const { text, from, to } = selectionOf(surface.field);
    if (from !== to) return;
    event.preventDefault();
    const [start, caret] = [rowStart(text, from), from + copiedRow.length];
    apply(surface, { text: copiedRow, from: start, to: start, select: [caret, caret] });
  };

  return { onToolKey, close, goToRow, field: { onKeyDown, onCopy, onCut: onCopy, onPaste } };
}
