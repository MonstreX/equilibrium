/** A pressed key as the browser names it. The code is the place on the keyboard, the same in every layout. */
export interface Key {
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

export const isSettingsKey = (key: Key): boolean =>
  key.code === "Comma" && key.ctrlKey && !key.shiftKey && !key.altKey && !key.metaKey;

/** 1 - larger, -1 - smaller, 0 - the initial size, null - not a size key. */
export function zoomDirection(key: Key): 1 | -1 | 0 | null {
  if (!key.ctrlKey || key.altKey || key.metaKey) return null;
  if (key.code === "Equal" || key.code === "NumpadAdd") return 1;
  // With Shift it is Ctrl+_, which undoes an edit in bash. "+" itself needs Shift.
  if ((key.code === "Minus" && !key.shiftKey) || key.code === "NumpadSubtract") return -1;
  if (key.code === "Digit0" || key.code === "Numpad0") return 0;
  return null;
}

export function nextZoom(zoom: number, direction: 1 | -1 | 0): number {
  if (direction === 0) return 1;
  return Math.min(3, Math.max(0.5, Math.round((zoom + direction * 0.1) * 10) / 10));
}
