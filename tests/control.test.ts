import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Remote } from "../src/main/browser/remote";
import { createControl } from "../src/main/control";
import { Store } from "../src/main/store";

let dir: string;
let store: Store;
const terminals = { windowLost: vi.fn() };
const agents = { pause: vi.fn(), resume: vi.fn(), seal: vi.fn() };
const files = { placeOnDisk: async () => "" };
const send = vi.fn();
let remote: Remote;
const cancel = vi.fn();
const saved = () => JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
const control = () => {
  const browser = { remote, pageAt: vi.fn(), pageOpens: vi.fn() };
  return createControl({ store, terminals, agents, files, browser }, async () => undefined);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), "ade-control-"));
  store = new Store(dir, () => undefined);
  remote = new Remote(send, cancel);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

describe("an action in the browser", () => {
  const act = () => remote.ask({ tabId: "t", command: { do: "read" } });

  it("ends with the answer of the app", async () => {
    remote.joined();
    const done = act();
    const report = { site: null, about: "", answer: "text" };
    control().browserDone(send.mock.calls[0][0].id, { report });
    await expect(done).resolves.toEqual(report);
    const refused = act();
    control().browserDone(send.mock.calls[1][0].id, { problem: "no such page" });
    await expect(refused).rejects.toThrow("no such page");
  });

  it("ends with a clear error when the app fails, and none begins without an app", async () => {
    await expect(act()).rejects.toThrow("no window");
    remote.joined();
    const lost = act();
    control().appLost();
    await expect(lost).rejects.toThrow("has failed during this action");
    await expect(act()).rejects.toThrow("no window");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("does not wait for ever", async () => {
    remote.joined();
    const late = expect(act()).rejects.toThrow("not answered in time");
    await vi.advanceTimersByTimeAsync(90_000);
    await late;
    // The page must not do it later on.
    expect(cancel).toHaveBeenCalledWith(send.mock.calls[0][0].id);
  });

  it("is stopped in the page as well when nobody wants it any more", async () => {
    remote.joined();
    const stop = new AbortController();
    const taken = remote.ask({ tabId: "t", command: { do: "read" } }, stop.signal);
    stop.abort(new Error("taken"));
    await expect(taken).rejects.toThrow("taken");
    expect(cancel).toHaveBeenCalledTimes(1);
    // One that has ended before is not.
    const later = new AbortController();
    const done = remote.ask({ tabId: "t", command: { do: "read" } }, later.signal);
    control().browserDone(send.mock.calls[1][0].id, { report: { site: null, about: "" } });
    await done;
    later.abort();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("the end of Windows", () => {
  it("is an ordinary end also if the last message of the app has not got out", () => {
    const { mayEnd, appLost } = control();
    mayEnd();
    expect(saved().open).toBe(true);
    appLost();
    expect(saved().open).toBe(false);
  });

  it("lets everything go on after a refusal", () => {
    const { mayEnd, appLost } = control();
    mayEnd();
    appLost();
    vi.advanceTimersByTime(61_000);
    expect(agents.resume).toHaveBeenCalledTimes(1);
    expect(saved().open).toBe(true);
    // The next loss of the app is a failure.
    appLost();
    expect(saved().open).toBe(true);
  });

  it("watches the agents again also if the state could not be saved", () => {
    const blocked = join(dir, "state.json.tmp");
    mkdirSync(blocked);
    control().mayEnd();
    rmdirSync(blocked);
    vi.advanceTimersByTime(1100);
    expect(saved().open).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(agents.resume).toHaveBeenCalledTimes(1);
  });
});
