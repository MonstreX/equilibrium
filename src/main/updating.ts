import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import { NOTES_FILE, RELEASES, type ReleaseNotes, type UpdatePeriod, type UpdateState } from "@shared/updates";
import { app } from "electron";
import type { UpdateMethod, WindowHandlers } from "./ipc/dispatch";
import { ownFetch } from "./own-fetch";
import { resourceOf } from "./resources";
import { placementOf } from "./update/placement";
import { notesFrom } from "./update/release";
import { Updater } from "./update/updater";

/** Tests put a server of their own here: they never ask GitHub. */
const SOURCE = process.env.ADE_UPDATE_SOURCE;

/** An app from the sources asks only when the user wants it. */
class QuietUpdater extends Updater {
  override follow(_period: UpdatePeriod): void {
    // Nothing is asked by itself.
  }
}

/** The updates of this app, with the network as the system has set it up. */
export function updaterOf(dataDir: string, tell: (state: UpdateState) => void): Updater {
  const data = join(dataDir, "updates");
  const Kind = app.isPackaged || SOURCE ? Updater : QuietUpdater;
  return new Kind({
    version: app.getVersion(),
    data,
    source: SOURCE || RELEASES,
    // Nothing but the name of the app is told, no cookies and no kind of system.
    ask: (url, options) => ownFetch(url, { ...options, credentials: "omit", headers: { "User-Agent": APP_NAME } }),
    placement: () => placementOf({ program: process.execPath, args: process.argv.slice(1), data }),
    tell,
  });
}

/** What the window may ask for. Nothing here waits for the end: the window follows the event `update`. */
export function updateHandlers(updates: Updater, restart: () => void): Pick<WindowHandlers, UpdateMethod> {
  return {
    updateState: () => updates.state,
    checkUpdates: () => void updates.check(),
    loadUpdate: () => void updates.load(),
    cancelUpdate: () => updates.cancel(),
    postponeUpdate: () => updates.postpone(),
    restartToUpdate: () => {
      if (updates.state.step !== "ready") throw new Error(t().update.notReady);
      restart();
    },
  };
}

/** What is new in the version that runs. */
export async function shippedNotes(): Promise<ReleaseNotes | null> {
  return notesFrom(await readFile(resourceOf(NOTES_FILE), "utf8").catch(() => ""));
}
