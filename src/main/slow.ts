import { appendFileSync, renameSync, statSync } from "node:fs";
import type { BrowserWindow } from "electron";

/** An answer later than this is felt as a hang. */
const SLOW_MS = 3000;
const LOG_LIMIT = 1_000_000;

/** Notes in a file when the app keeps the user waiting: afterwards nobody could tell what it was. */
export class SlowLog {
  constructor(private readonly file: string) {}

  note(text: string): void {
    try {
      if ((statSync(this.file, { throwIfNoEntry: false })?.size ?? 0) > LOG_LIMIT) {
        renameSync(this.file, this.file.replace(/(\.log)?$/, ".previous.log"));
      }
      appendFileSync(this.file, `${new Date().toISOString()} ${text}\n`);
    } catch (error) {
      console.error(error);
    }
  }

  /** Only the name of the call is written down: its arguments may hold texts and paths of the user. */
  async watch<T>(name: string, answer: Promise<T>): Promise<T> {
    const start = Date.now();
    const timer = setTimeout(() => this.note(`${name}: no answer for ${SLOW_MS} ms`), SLOW_MS);
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
      const spent = Date.now() - start;
      if (spent >= SLOW_MS) this.note(`${name}: answered after ${spent} ms`);
    }
  }

  follow(window: BrowserWindow): void {
    window.on("unresponsive", () => this.note("The window does not respond"));
    window.on("responsive", () => this.note("The window responds again"));
    window.webContents.on("render-process-gone", (_event, { reason }) => this.note(`The window is gone: ${reason}`));
  }
}
