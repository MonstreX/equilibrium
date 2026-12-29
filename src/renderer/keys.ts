import type { Key } from "@shared/keys";

/** Whether Enter sends the message; otherwise it begins a new line. */
export const sendsMessage = ({ ctrlKey, shiftKey }: Pick<Key, "ctrlKey" | "shiftKey">, way: "enter" | "ctrlEnter") =>
  way === "enter" ? !shiftKey : ctrlKey;

export type TerminalAction = "copy" | "paste" | "search";

/** What a key does in the terminal instead of going to the program. */
export function terminalAction(key: Key, hasSelection: boolean): TerminalAction | null {
  if (!key.ctrlKey || key.altKey || key.metaKey) return null;
  if (key.code === "KeyC" && (hasSelection || key.shiftKey)) return "copy";
  if (key.code === "KeyV") return "paste";
  if (key.code === "KeyF" && key.shiftKey) return "search";
  return null;
}

export type FieldAction =
  | "submit"
  | "complete"
  | "completeBack"
  | "older"
  | "newer"
  | "find"
  | "copy"
  | "cancel"
  | "clearScreen"
  | "empty"
  | "leaveShell"
  | "search"
  | "pageUp"
  | "pageDown";

/** The text of the input field of a terminal and what is selected in it. */
export interface FieldText {
  text: string;
  from: number;
  to: number;
}

const PLAIN: Partial<Record<string, FieldAction>> = {
  Escape: "empty",
  Tab: "complete",
  PageUp: "pageUp",
  PageDown: "pageDown",
};

function withCtrl({ code, shiftKey }: Key, { text, from, to }: FieldText): FieldAction | null {
  if (code === "KeyC") return from < to ? "copy" : "cancel";
  if (code === "KeyF") return shiftKey ? "search" : null;
  if (shiftKey) return null;
  if (code === "KeyR") return "find";
  if (code === "KeyL") return "clearScreen";
  if (code === "KeyD" && !text) return "leaveShell";
  return null;
}

/** What a key does in the input field of a terminal besides editing the text. */
export function fieldAction(key: Key & { key: string }, field: FieldText): FieldAction | null {
  if (key.metaKey || key.altKey) return null;
  if (key.ctrlKey) return withCtrl(key, field);
  if (key.shiftKey) return key.key === "Tab" ? "completeBack" : null;
  const { text, from, to } = field;
  if (key.key === "Enter") return "submit";
  if (key.key === "ArrowUp") return text.slice(0, from).includes("\n") ? null : "older";
  if (key.key === "ArrowDown") return text.slice(to).includes("\n") ? null : "newer";
  return PLAIN[key.key] ?? null;
}

export type PaneAction = "right" | "down" | "close" | "toLeft" | "toRight" | "toUp" | "toDown";

const PANE_ARROWS: Partial<Record<string, PaneAction>> = {
  ArrowLeft: "toLeft",
  ArrowRight: "toRight",
  ArrowUp: "toUp",
  ArrowDown: "toDown",
};

/** Keys that split a tab and move between its panes, the same as in Warp. */
export function paneAction({ code, ctrlKey, shiftKey, altKey, metaKey }: Key): PaneAction | null {
  if (!ctrlKey || metaKey || shiftKey === altKey) return null;
  if (altKey) return PANE_ARROWS[code] ?? null;
  return ({ KeyD: "right", KeyE: "down", KeyW: "close" } as const)[code] ?? null;
}
