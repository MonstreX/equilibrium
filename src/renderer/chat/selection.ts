import type { MouseEvent } from "react";
import { copyText, settingsNow } from "../state";

function selected(): Range | null {
  const selection = window.getSelection();
  return selection && !selection.isCollapsed ? selection.getRangeAt(0).cloneRange() : null;
}

function same(a: Range, b: Range): boolean {
  return a.compareBoundaryPoints(Range.START_TO_START, b) === 0 && a.compareBoundaryPoints(Range.END_TO_END, b) === 0;
}

/** What has been selected with the mouse is copied when the button is released, wherever this happens. */
export function copySelected({ button, target }: MouseEvent): void {
  if (button !== 0 || (target instanceof Element && target.closest("input, textarea, select"))) return;
  const before = selected();
  let cleared = false;
  // The browser changes the selection after these listeners, hence the timers.
  setTimeout(() => {
    cleared = selected() === null;
  });
  const released = () => {
    const now = selected();
    // A click on a button leaves an older selection as it was.
    if (!now || (before && !cleared && same(before, now))) return;
    const text = window.getSelection()?.toString() ?? "";
    if (text.trim() && settingsNow().copyOnSelect) copyText(text);
  };
  window.addEventListener("mouseup", () => setTimeout(released), { once: true, capture: true });
}
