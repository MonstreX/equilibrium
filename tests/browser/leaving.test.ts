import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Leaving } from "../../src/main/pages/leaving";

/** A page that answers after `answer` milliseconds, or never. */
class Contents extends EventEmitter {
  answer = Number.POSITIVE_INFINITY;
  crashed = false;
  ended = 0;
  url = "http://localhost/";
  readonly mainFrame = {
    executeJavaScript: () =>
      new Promise<void>((done) => {
        if (Number.isFinite(this.answer)) setTimeout(done, this.answer);
      }),
  };
  getURL = () => this.url;
  isCrashed = () => this.crashed;
  isDestroyed = () => false;
  forcefullyCrashRenderer = () => {
    this.ended++;
    this.crashed = true;
    this.emit("render-process-gone");
  };
}

let contents: Contents;
let leaving: Leaving;
beforeEach(() => {
  vi.useFakeTimers();
  contents = new Contents();
  leaving = new Leaving(contents as unknown as WebContents);
});
afterEach(() => vi.useRealTimers());

describe("Leaving", () => {
  it("ends a page that hangs and goes on once more", async () => {
    const go = vi.fn();
    leaving.to(go);
    expect(go).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2900);
    expect(contents.ended).toBe(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(contents.ended).toBe(1);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("leaves a page alone that answers, however long the next one takes", async () => {
    contents.answer = 2500;
    const go = vi.fn();
    leaving.to(go);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(contents.ended).toBe(0);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("does not end what has come in time, and asks the next page anew", async () => {
    const go = vi.fn();
    leaving.to(go);
    await vi.advanceTimersByTimeAsync(1000);
    leaving.arrived();
    await vi.advanceTimersByTimeAsync(1000);
    leaving.to(go);
    await vi.advanceTimersByTimeAsync(2500);
    expect(contents.ended).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(contents.ended).toBe(1);
    expect(go).toHaveBeenCalledTimes(3);
  });

  it("counts from the first wish and follows the last one", async () => {
    const [first, last] = [vi.fn(), vi.fn()];
    leaving.to(first);
    for (const wish of [first, last]) {
      await vi.advanceTimersByTimeAsync(1400);
      leaving.to(wish);
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(contents.ended).toBe(1);
    expect(first).toHaveBeenCalledTimes(2);
    expect(last).toHaveBeenCalledTimes(2);
  });

  it("asks nothing of a crashed or an empty page", async () => {
    contents.crashed = true;
    const go = vi.fn();
    leaving.to(go);
    await vi.advanceTimersByTimeAsync(10_000);
    contents.crashed = false;
    contents.url = "";
    leaving.to(go);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(contents.ended).toBe(0);
    expect(go).toHaveBeenCalledTimes(2);
  });
});
