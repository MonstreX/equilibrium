import { join } from "node:path";
import { findTheme } from "@shared/defaults";
import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import type { AppState } from "@shared/types";
import { app, BrowserWindow, dialog, nativeTheme } from "electron";
import { desktop, type EndEvents } from "./desktop";
import { showWhenReady } from "./first-show";
import { FRAME_PREFERENCES, guardFrames } from "./frames";
import { resourceOf } from "./resources";
import { titleBarOf } from "./title-bar";

const SIZE_SAVED_AFTER_MS = 300;
const CRASHES_A_MINUTE = 3;

/** What crashes more than three times in a minute is not started again without a question. */
export class Crashes {
  private times: number[] = [];

  tooOften(): boolean {
    const now = Date.now();
    this.times = [...this.times.filter((time) => now - time < 60_000), now];
    return this.times.length > CRASHES_A_MINUTE;
  }
}

export type WindowSize = AppState["window"];

export interface WindowEvents extends EndEvents {
  resized(size: WindowSize): void;
  closed(): void;
  /** The page has crashed; everything it knew is gone. Returns whether it has to be opened again. */
  crashed(): boolean;
  /** The page is there again after a crash. */
  recovered(): void;
}

function keepSize(window: BrowserWindow, known: WindowSize, events: WindowEvents): void {
  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    clearTimeout(timer);
    if (window.isDestroyed()) return;
    const { width, height } = window.getNormalBounds();
    const maximized = window.isMaximized();
    if (known.width === width && known.height === height && known.maximized === maximized) return;
    known = { width, height, maximized };
    events.resized(known);
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(save, SIZE_SAVED_AFTER_MS);
  };
  window.on("resize", later);
  window.on("maximize", later);
  window.on("unmaximize", later);
  window.on("close", save);
  // At the end of the app the core ends before the window is closed.
  window.on("hide", save);
}

/** Opens the page again after a crash; the terminals live in the core and go on. */
function recover({ webContents }: BrowserWindow, events: WindowEvents): void {
  const crashes = new Crashes();
  const reload = () => {
    webContents.once("did-finish-load", events.recovered);
    webContents.reload();
  };
  webContents.on("render-process-gone", (_event, { reason }) => {
    if (reason === "clean-exit") return;
    console.error(`The window has crashed: ${reason}`);
    if (!events.crashed()) return;
    if (!crashes.tooOften()) {
      // Not inside of the event: the page is still being taken down.
      setImmediate(reload);
      return;
    }
    const again = dialog.showMessageBox({
      type: "error",
      title: APP_NAME,
      message: t().app.windowFails,
      detail: t().app.windowFailsMore,
      buttons: [t().app.openWindowAgain, t().app.closeApp],
    });
    again.then(({ response }) => (response === 0 ? reload() : app.quit())).catch(() => app.quit());
  });
}

/** Where the page comes from while it is being developed. */
export const devServer = () => (app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL);

export function openWindow(state: AppState, events: WindowEvents): BrowserWindow {
  const { width, height, maximized } = state.window;
  const window = new BrowserWindow({
    width,
    height,
    minWidth: 640,
    minHeight: 400,
    show: false,
    title: APP_NAME,
    icon: resourceOf("logo", desktop.icon),
    // The page draws the bar itself, see `TitleBar.tsx`.
    titleBarStyle: "hidden",
    titleBarOverlay: titleBarOf(state),
    backgroundColor: findTheme(state.settings, nativeTheme.shouldUseDarkColors).colors.background,
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // The page tells how much of the output it has shown; a slowed down one would hold up the programs.
      backgroundThrottling: false,
      ...FRAME_PREFERENCES,
    },
  });
  showWhenReady(window, () => (maximized ? window.maximize() : window.show()), desktop.tellsFirstPicture);
  keepSize(window, state.window, events);
  recover(window, events);
  window.on("closed", events.closed);
  desktop.followEnd(window, events);
  // The interface is one page: nothing in it may lead the window elsewhere.
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  guardFrames(window.webContents);

  const server = devServer();
  if (server) void window.loadURL(server);
  else void window.loadFile(join(import.meta.dirname, "../renderer/index.html"));
  return window;
}
