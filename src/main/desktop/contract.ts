import type { Api } from "@shared/api";
import type { BrowserWindow } from "electron";

export type Badge = Parameters<Api["setBadge"]>[0];

/** Of the theme: for what is on the screen before the app has read its settings. */
export interface StartColors {
  background: string;
  text: string;
}

export interface EndEvents {
  /** The system asks whether it may shut down, and may still be refused. */
  mayEnd(): void;
  /** The system is shutting down and ends the app without the usual events. */
  ending(): void;
}

/**
 * The desktop the window is shown on (ADR-0010). Here stands only what Electron does not do in the same way everywhere:
 * the buttons of the title bar, flashing and notifications are the same in Windows and in Linux.
 */
export interface Desktop {
  /** File in `resources/logo` with the icon of the window. */
  icon: string;
  /** Whether Electron always tells here that a window has its first picture. */
  tellsFirstPicture: boolean;
  /** Tells the system which program this is, so that it shows its notifications. Called before the app is ready. */
  introduce(name: string, isPackaged: boolean): void;
  /** Shows a sign on the icon of the window, or takes it away. A desktop without such signs does nothing. */
  showBadge(window: BrowserWindow, badge: Badge): void;
  followEnd(window: BrowserWindow, events: EndEvents): void;
  /** Called with every state: leaves what the next start of the app shows before its window is there. */
  prepareStart(dataDir: string, colors: StartColors): void;
  /** The shortcuts of this app start it the quickest way. Called some time after the start. */
  leadShortcuts(): void;
}
