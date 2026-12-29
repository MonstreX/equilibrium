import { findTheme } from "@shared/defaults";
import type { AppState } from "@shared/types";
import { type BrowserWindow, nativeTheme, type TitleBarOverlay } from "electron";

/** To the size of the text: its buttons grow with it. */
const HEIGHT = 2.75;
/** The buttons of Windows need this much. */
const MIN_HEIGHT = 28;

/** The buttons of the window stay those of Windows; they only take the colours of the theme. */
export function titleBarOf({ settings }: AppState): TitleBarOverlay {
  const { surface, text } = findTheme(settings, nativeTheme.shouldUseDarkColors).colors;
  const height = Math.max(MIN_HEIGHT, Math.round(settings.uiFontSize * HEIGHT));
  return { color: surface, symbolColor: text, height };
}

export function colourTitleBar(window: BrowserWindow | undefined, state: AppState): void {
  if (window && !window.isDestroyed()) window.setTitleBarOverlay(titleBarOf(state));
}
