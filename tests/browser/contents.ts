import { EventEmitter } from "node:events";
import { vi } from "vitest";

/** Plays the page of Electron: a test says how each loading ends. */
export class FakeContents extends EventEmitter {
  readonly navigationHistory = {
    ...{ canGoBack: () => false, canGoForward: () => false, goBack: () => undefined, goForward: () => undefined },
    ...{ getActiveIndex: () => 0, getEntryAtIndex: () => undefined },
  };
  readonly mainFrame = {
    ...{ url: "", origin: "null", frameTreeNodeId: 1, parent: null, framesInSubtree: [] },
    ...{ isDestroyed: () => false, executeJavaScript: async () => 1 },
  };
  readonly ends: { done(): void; fail(error: object): void }[] = [];
  readonly loadURL = vi.fn((_url: string) => new Promise<void>((done, fail) => this.ends.push({ done, fail })));
  /** A script of the page keeps it busy, so that it answers nothing. */
  busy = false;
  readonly debugger = {
    attached: false,
    isAttached: () => this.debugger.attached,
    attach: () => {
      this.debugger.attached = true;
    },
    detach: () => {
      this.debugger.attached = false;
    },
    sendCommand: () => (this.busy ? new Promise(() => undefined) : Promise.resolve({ result: { value: true } })),
  };
  backgroundThrottling = true;
  crashed = false;
  url = "about:blank";
  getURL = () => this.url;
  getTitle = () => "";
  isDestroyed = () => false;
  isCrashed = () => this.crashed;
  /** The page goes elsewhere by itself. */
  goes = false;
  isLoadingMainFrame = () => this.goes;
  setWindowOpenHandler = () => undefined;
  reload = () => undefined;
  close = () => undefined;
  forcefullyCrashRenderer = () => this.crash();

  /** The page is left for another address. */
  begin() {
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  }
  /** Ends a loading with nothing to show for it, on demand or by itself. */
  readonly stop = vi.fn(() => {
    this.goes = false;
    this.emit("did-stop-loading");
    this.ends.at(-1)?.fail({ code: "ERR_FAILED" });
  });
  refuse(code: string) {
    this.emit("did-fail-load", {}, -2, code, "", true);
    this.ends.at(-1)?.fail({ code });
  }
  crash() {
    this.crashed = true;
    this.emit("render-process-gone", {}, { reason: "crashed" });
  }
  /** The page of the address that was asked for last is there, but not all that belongs to it. */
  show() {
    this.crashed = false;
    this.url = this.loadURL.mock.lastCall?.[0] ?? "";
    this.emit("did-navigate", {}, this.url);
  }
  finish() {
    this.show();
    this.ends.at(-1)?.done();
  }
}
