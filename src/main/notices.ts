import type { WebContents } from "electron";

/** Messages for the user. They wait while the page cannot show them. */
export class Notices {
  private ready = false;
  private waiting: string[] = [];

  constructor(private readonly show: (message: string) => void) {}

  follow(page: WebContents): void {
    page.on("did-start-loading", () => {
      this.ready = false;
    });
    page.on("render-process-gone", () => {
      this.ready = false;
    });
    page.on("did-finish-load", () => {
      this.ready = true;
      for (const message of this.waiting.splice(0)) this.show(message);
    });
  }

  /** The page will be loaded again in a moment, and what it shows now will be gone. */
  hold(): void {
    this.ready = false;
  }

  tell(message: string): void {
    if (this.ready) this.show(message);
    else this.waiting.push(message);
  }
}
