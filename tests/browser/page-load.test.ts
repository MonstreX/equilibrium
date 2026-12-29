import type { Session } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Page } from "../../src/main/pages/page";
import { FakeContents } from "./contents";

let contents: FakeContents;
vi.mock("electron", () => ({
  WebContentsView: class {
    webContents = contents;
    setBackgroundColor = () => undefined;
  },
  webFrameMain: {},
}));

const LOCAL = "http://localhost:3000/";
const FAR = "https://example.com/";
let page: Page;
beforeEach(() => {
  vi.useFakeTimers();
  contents = new FakeContents();
  const events = { changed: vi.fn(), opens: vi.fn(), settings: vi.fn(), answer: vi.fn(), leaves: () => false };
  page = new Page({} as Session, events);
});
afterEach(() => {
  vi.useRealTimers();
});
const pass = (time = 1000) => vi.advanceTimersByTimeAsync(time);
const asked = () => contents.loadURL.mock.calls.map(([url]) => url);
/** The server sends a page, and Chromium loses it. */
const lose = () => {
  page.answered("page");
  contents.stop();
};

it.each([LOCAL, FAR])("opens %s again if the page of the server has got lost", async (url) => {
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  page.navigate(url);
  lose();
  await pass(100);
  expect(page.loading).toBe(true);
  await pass();
  expect(asked()).toEqual([url, url]);
  page.answered("page");
  contents.emit("did-navigate", {}, url);
  contents.ends.at(-1)?.done();
  await pass();
  expect(page.loading).toBe(false);
  expect(asked()).toHaveLength(2);
});

it("gives up after a few times, and at once when the tab is closed", async () => {
  page.navigate(FAR);
  for (let round = 0; round < 9; round++) {
    lose();
    await pass();
  }
  expect(asked()).toHaveLength(4);
  expect(page.loading).toBe(false);
  page.navigate(FAR);
  lose();
  page.close();
  await pass();
  expect(asked()).toHaveLength(5);
});

it("does not start a page again that was shown and has crashed then", async () => {
  page.navigate(FAR);
  page.answered("page");
  contents.emit("did-navigate", {}, FAR);
  // Electron ends the loading before it tells of the crash.
  contents.stop();
  await pass(10);
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  await pass();
  expect(asked()).toEqual([FAR]);
  expect(page.state()).toMatchObject({ loading: false, error: expect.stringContaining("crashed") });
});

it("does not ask twice if the loading stops without a page from the server", async () => {
  // An empty answer, an address of another program, or unsaved input that keeps the page before.
  page.navigate(FAR);
  contents.stop();
  await pass();
  expect(asked()).toEqual([FAR]);
  expect(page.loading).toBe(false);
});

it("does not ask twice for a file, but goes on if another one is saved meanwhile", async () => {
  page.navigate(`${FAR}a.zip#part`);
  lose();
  page.downloads([`${FAR}a.zip`, "https://files.test/a.zip"]);
  await pass();
  expect(asked()).toHaveLength(1);
  expect(page.loading).toBe(false);
  page.navigate(LOCAL);
  contents.refuse("ERR_CONNECTION_REFUSED");
  page.downloads([`${FAR}other.zip`]);
  await pass();
  expect(asked().slice(1)).toEqual([LOCAL, LOCAL]);
});

it("notices a lost page also if the answer of the server is told late", async () => {
  page.navigate(FAR);
  contents.stop();
  await pass(100);
  page.answered("page");
  await pass(1200);
  expect(asked()).toEqual([FAR, FAR]);
  // Of a page that was shown it says nothing new.
  contents.emit("did-navigate", {}, FAR);
  contents.stop();
  page.answered("page");
  await pass(2000);
  expect(asked()).toHaveLength(2);
  expect(page.loading).toBe(false);
});

it.each([
  ["is told before the end", undefined, 2],
  ["is told after the end", undefined, 2],
  ["leads to an empty answer or another program", "none", 1],
] as const)(
  "opens a page again that a crash has stopped before the server could answer: it %s",
  async (when, answer, times) => {
    const crash = () => contents.emit("render-process-gone", {}, { reason: "crashed" });
    page.navigate(FAR);
    if (answer) page.answered(answer);
    if (when === "is told before the end") crash();
    contents.stop();
    await pass(12);
    if (when !== "is told before the end") crash();
    await pass(2000);
    expect(asked()).toHaveLength(times);
    // The crash belongs to the first try, so a second one without an answer is the last.
    contents.stop();
    await pass(2000);
    expect(asked()).toHaveLength(times);
    expect(page.loading).toBe(false);
  },
);

it("knows a late file by its address, however that was written", async () => {
  page.navigate("Files.test/a b.zip");
  contents.stop();
  page.answered("page");
  await pass(500);
  page.downloads(["https://files.test/a%20b.zip"]);
  await pass(2000);
  expect(asked()).toHaveLength(1);
  expect(page.loading).toBe(false);
});

it.each(["lost", "refused"])(
  "does not come back to an address that was %s once another page is opened",
  async (how) => {
    page.navigate(LOCAL);
    if (how === "lost") lose();
    else contents.refuse("ERR_CONNECTION_REFUSED");
    await pass(400);
    contents.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
    contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    expect(page.loading).toBe(true);
    contents.goes = true;
    contents.begin();
    await pass(5000);
    expect(asked()).toEqual([LOCAL]);
    contents.goes = false;
    contents.emit("did-navigate", {}, FAR);
    await pass(2000);
    expect(asked()).toEqual([LOCAL]);
    expect(page.loading).toBe(false);
  },
);

it("goes on with a lost address if the page before only leads to a file", async () => {
  page.navigate(LOCAL);
  lose();
  await pass(400);
  contents.goes = true;
  contents.begin();
  await pass(3000);
  expect(asked()).toEqual([LOCAL]);
  page.downloads([`${FAR}other.zip`]);
  contents.goes = false;
  contents.emit("did-stop-loading");
  await pass(500);
  expect(asked()).toEqual([LOCAL, LOCAL]);
});

it("gives a lost address up if the page before fails on its own way", async () => {
  page.navigate(LOCAL);
  lose();
  await pass(400);
  contents.begin();
  contents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", FAR, true);
  await pass(3000);
  expect(asked()).toEqual([LOCAL]);
  expect(page.state()).toMatchObject({ loading: false, error: "ERR_NAME_NOT_RESOLVED" });
});

it("does not take what is told of another address for an answer to its own", async () => {
  page.navigate(FAR);
  page.answered("none");
  contents.stop();
  await pass(50);
  contents.begin();
  page.answered("page");
  page.downloads([`${FAR}other.zip`]);
  await pass(3000);
  expect(asked()).toEqual([FAR]);
  expect(page.loading).toBe(false);
});

it("does not ask twice if nothing is told of the answer and nothing has crashed", async () => {
  // As with a site whose service worker passes the requests on.
  page.navigate(FAR);
  contents.begin();
  contents.stop();
  await pass(3000);
  expect(asked()).toEqual([FAR]);
  expect(page.loading).toBe(false);
});

it("remembers a crash until a page stands there, but not for more than one try", async () => {
  const cut = async () => {
    contents.begin();
    contents.stop();
    await pass(3000);
  };
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  contents.emit("did-navigate", {}, "about:blank");
  page.navigate(FAR);
  await cut();
  await cut();
  expect(asked()).toEqual([FAR, FAR]);
  expect(page.loading).toBe(false);
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  contents.emit("did-navigate", {}, LOCAL);
  page.navigate(FAR);
  await cut();
  expect(asked()).toEqual([FAR, FAR, FAR]);
  // Nor after a failure that says why.
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  page.navigate(LOCAL);
  contents.begin();
  contents.refuse("ERR_NAME_NOT_RESOLVED");
  await pass();
  page.navigate(FAR);
  await cut();
  expect(asked().slice(3)).toEqual([LOCAL, FAR]);
});

it("opens an address again that was forgotten because the page before crashed when it was asked to go", async () => {
  page.navigate(FAR);
  await pass(100);
  contents.goes = true;
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  // Without that Chromium goes on waiting for the page before, and takes no other address.
  expect(contents.stop).toHaveBeenCalledTimes(1);
  await pass(2000);
  expect(asked()).toEqual([FAR, FAR]);
  // What Chromium says of the first try now is no news of the second.
  contents.begin();
  contents.ends[0]?.fail({ code: "ERR_ABORTED" });
  await pass(10);
  expect(page.loading).toBe(true);
  page.answered("page");
  contents.goes = false;
  contents.finish();
  await pass(3000);
  expect(asked()).toHaveLength(2);
  expect(page.state()).toMatchObject({ loading: false, error: undefined });
});

it("forgets the crash of the page before when the next one is there, but not a crash of its own", async () => {
  const crash = () => contents.emit("render-process-gone", {}, { reason: "crashed" });
  const mayCome = page.navigate(FAR);
  contents.begin();
  expect(mayCome()).toBe(true);
  crash();
  contents.finish();
  expect(mayCome()).toBe(false);
  await pass(10);
  expect(page.state().error).toBeUndefined();
  crash();
  expect(page.state().error).toContain("crashed");
});

it("leaves a newer opening of the same address alone", async () => {
  page.navigate(FAR);
  lose();
  await pass(300);
  page.navigate(FAR);
  page.answered("page");
  contents.emit("did-navigate", {}, FAR);
  await pass(2000);
  expect(asked()).toHaveLength(2);
  expect(page.loading).toBe(true);
  // The end of an older one, told late, does not end the newer one.
  page.navigate(FAR);
  contents.ends.at(-2)?.fail({ code: "ERR_ABORTED" });
  await pass(10);
  expect(page.loading).toBe(true);
  lose();
  await pass();
  expect(asked()).toHaveLength(4);
});

it("takes a failure with a reason for an answer, except from a server of the computer that just starts", async () => {
  for (const [url, code, times] of [
    [FAR, "ERR_FAILED", 1],
    [FAR, "ERR_CONNECTION_REFUSED", 1],
    [LOCAL, "ERR_CONNECTION_REFUSED", 2],
  ] as const) {
    contents.loadURL.mockClear();
    page.navigate(url);
    page.answered("page");
    contents.refuse(code);
    await pass();
    expect(asked(), `${url} ${code}`).toHaveLength(times);
  }
});
