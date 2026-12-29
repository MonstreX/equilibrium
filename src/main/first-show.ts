import type { BrowserWindow } from "electron";

const PATIENCE_MS = 500;

const shown = new WeakSet<BrowserWindow>();

/** Whether the window has been shown; before that it comes by itself, and nobody else may show it. */
export const wasShown = (window: BrowserWindow): boolean => shown.has(window);

/**
 * Shows a new window with its first picture, so that nobody sees it empty. Where Electron may not tell of the picture
 * (`isTold`), the window is shown soon after its page has been loaded at the latest.
 */
export function showWhenReady(window: BrowserWindow, show: () => void, isTold: boolean): void {
  let timer: NodeJS.Timeout | undefined;
  let isShown = false;
  const now = () => {
    clearTimeout(timer);
    if (isShown || window.isDestroyed()) return;
    isShown = true;
    shown.add(window);
    show();
  };
  window.once("ready-to-show", now);
  if (isTold) return;
  window.webContents.once("did-finish-load", () => {
    if (!isShown) timer = setTimeout(now, PATIENCE_MS);
  });
}
