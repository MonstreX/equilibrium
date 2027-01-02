import { within } from "@shared/waits";
import { type Box, findFrames } from "./frames";
import type { Page } from "./page";
import { Queue } from "./queue";

const SETTLE_MS = 5000;
const WAKE_MS = 2000;
const REST_MS = 1000;
/** The first picture of a hidden page may never come, for example if it has a frame; the next one does. */
const PICTURE_MS = [1500, 3000, 6000];
/** A page may be busy for a while with something of its own, for example when it has just been loaded. */
const HANGS_MS = 2000;
/** Whether the page is being drawn: animations and the wheel of the mouse wait for that. */
const IS_DRAWN =
  "new Promise((done) => { requestAnimationFrame(() => done(true)); setTimeout(() => done(false), 100); })";

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The user has not been asked about this site yet. */
export class StrangeSite extends Error {
  constructor(readonly site: string) {
    super(`No permission for ${site}`);
  }
}

/** The steps an action consists of. Each of them ends at once when the order they belong to is cancelled. */
export class Steps {
  readonly queue = new Queue();
  /** The sites of the order that is being done, see `Order`. */
  sites: string[] | undefined;

  constructor(readonly page: Page) {}

  readonly may = (site: string | null): boolean => !this.sites || site === null || this.sites.includes(site);

  admit(site: string | null): void {
    if (site !== null && !this.may(site)) throw new StrangeSite(site);
  }

  /** A frame with a page of another site is no part of the page: it needs a permission of its own. */
  async admitFrames(touches: (box: Box) => boolean): Promise<void> {
    const strange = this.page.strangeFrames(this.may);
    if (strange.length === 0) return;
    const frames = await findFrames((method, params) => this.send(method, params), strange);
    this.admit(frames.find(({ boxes }) => boxes.some(touches))?.site ?? null);
  }

  /** What belongs together, so that no key and no button stays pressed when the order is cancelled in between. */
  input(method: string, events: Record<string, unknown>[]): Promise<void> {
    this.queue.check();
    const work = async () => {
      for (const event of events) await this.raw(method, event);
    };
    return this.queue.step(work());
  }

  async send<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.queue.check();
    return this.queue.step(this.raw<T>(method, params));
  }

  /** Belongs to no order, so nothing cancels it. */
  raw<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.page.contents.debugger.sendCommand(method, params) as Promise<T>;
  }

  /** What of the page can be seen, as a PNG in base64. */
  async picture(): Promise<string> {
    for (const limit of PICTURE_MS) {
      const shot = this.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      const done = await within(limit, shot).catch(() => undefined);
      this.queue.check();
      if (done) return done.data;
    }
    throw new Error("The page did not give a picture in time.");
  }

  async loaded(limit = SETTLE_MS): Promise<void> {
    const end = Date.now() + limit;
    while (this.page.loading && Date.now() < end) {
      await sleep(50);
      this.queue.check();
    }
  }

  /** Waits until the page has done what it was asked to. */
  async settled(limit = SETTLE_MS): Promise<void> {
    await sleep(100);
    this.queue.check();
    await this.loaded(limit);
  }

  /** A page nobody looks at is not drawn until somebody takes a picture of it; after that it goes on by itself. */
  async wake(): Promise<void> {
    const wake = async () => {
      const options = { awaitPromise: true, returnByValue: true };
      const { result } = await this.send<{ result: { value?: unknown } }>("Runtime.evaluate", {
        ...{ expression: IS_DRAWN, ...options },
      });
      if (result.value !== true) await this.send("Page.captureScreenshot", { format: "jpeg", quality: 1 });
    };
    // A busy page is no reason to refuse the action itself.
    await within(WAKE_MS, wake()).catch(() => undefined);
    this.queue.check();
  }

  /** The page believes to have the focus, even when the user looks elsewhere. */
  async focus(enabled: boolean): Promise<void> {
    await within(REST_MS, this.raw("Emulation.setFocusEmulationEnabled", { enabled })).catch(() => undefined);
  }

  /**
   * An endless loop would keep the page busy for ever. A page that answers has nothing to be ended. Returns whether the
   * page goes on: one that hung already when the protocol came to it does not take this order either.
   */
  async unstick(): Promise<boolean> {
    try {
      await within(HANGS_MS, this.raw("Runtime.evaluate", { expression: "1" }));
    } catch {
      const ended = within(REST_MS, this.raw("Runtime.terminateExecution"));
      return ended.then(
        () => true,
        () => false,
      );
    }
    return true;
  }
}
