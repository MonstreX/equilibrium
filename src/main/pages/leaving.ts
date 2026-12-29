import { within } from "@shared/waits";
import type { WebContents } from "electron";

/** A page may be busy with loading itself; one that says nothing for so long hangs. */
const HANGS_MS = 3000;
const GONE_MS = 5000;

/** Ends the page together with its process. Its place stays and can take another page. */
export async function endProcess(contents: WebContents): Promise<void> {
  if (contents.isCrashed()) return;
  const gone = new Promise<void>((done) => contents.once("render-process-gone", () => done()));
  contents.forcefullyCrashRenderer();
  await within(GONE_MS, gone);
}

/**
 * Brings the user from one page to the next. Pages of one server share a process, so one that hangs would keep its place
 * for ever: neither another address nor a reload gets through.
 */
export class Leaving {
  /** The question whether the page is alive, as long as nothing has settled it. */
  private question: Promise<boolean> | undefined;
  /** Only the last wish of the user counts. */
  private wish: () => void = () => undefined;

  constructor(private readonly contents: WebContents) {}

  to(go: () => void): void {
    this.wish = go;
    // It has to reach the page before the page is told to leave. Who presses again and again must not start it anew.
    if (!this.question) {
      this.end().catch((error: Error) => console.error(`A page of the browser that hangs: ${error.message}`));
    }
    go();
  }

  /** The wish has come true: with another page, with one that says why there is none, or with a download. */
  arrived(): void {
    this.question = undefined;
  }

  private async end(): Promise<void> {
    const question = this.answers();
    this.question = question;
    const answered = await question;
    if (this.question !== question) return;
    try {
      if (answered || this.contents.isDestroyed()) return;
      await endProcess(this.contents);
      if (!this.contents.isDestroyed()) this.wish();
    } finally {
      this.question = undefined;
    }
  }

  private async answers(): Promise<boolean> {
    const { contents } = this;
    if (contents.isCrashed() || !contents.getURL()) return true;
    const answer = contents.mainFrame.executeJavaScript("1").then(
      () => true,
      // It is on its way already.
      () => true,
    );
    return within(HANGS_MS, answer).catch(() => false);
  }
}
