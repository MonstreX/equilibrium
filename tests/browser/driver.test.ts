import type { Session } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command, Report } from "../../src/main/browser/orders";
import { Driver } from "../../src/main/pages/driver";
import { Page } from "../../src/main/pages/page";
import { FakeContents } from "./contents";

let contents: FakeContents;
vi.mock("electron", () => ({
  WebContentsView: class {
    webContents = contents;
    setBackgroundColor = () => undefined;
  },
  nativeImage: {},
  webFrameMain: {},
}));

const HOME = "https://home.test/";
const NEXT = "https://next.test/";
const CRASHED = "The page has crashed. Open it again.";
/** Before an action a busy page gets a few seconds to answer. */
const PREPARED = 4000;
/** An order that waits for a page looks several times a second whether it is still wanted. */
const AT_ONCE = 100;
let page: Page;
let driver: Driver;
beforeEach(async () => {
  vi.useFakeTimers();
  contents = new FakeContents();
  const events = { changed: vi.fn(), opens: vi.fn(), settings: vi.fn(), answer: vi.fn(), leaves: () => false };
  page = new Page({} as Session, events);
  driver = new Driver(page, () => ({ driven: true, shown: false }));
  page.navigate(HOME);
  contents.finish();
  await pass();
  contents.loadURL.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});
const pass = (time = 1000) => vi.advanceTimersByTimeAsync(time);
const asked = () => contents.loadURL.mock.calls.map(([url]) => url);

let count = 0;
/** What an agent hears; `undefined` as long as its order is being done. */
function order(command: Command) {
  const heard: { report?: Report; problem?: string } = {};
  count++;
  driver.perform({ id: String(count), command }).then(
    (report) => {
      heard.report = report;
    },
    (error: Error) => {
      heard.problem = error.message;
    },
  );
  return heard;
}
const open = (url: string) => order({ do: "open", url });

describe("an order that opens an address", () => {
  it("goes on if the page before crashes on the way", async () => {
    const heard = open(NEXT);
    await pass(50);
    expect(asked()).toEqual([NEXT]);
    contents.begin();
    contents.crash();
    contents.stop();
    await pass();
    expect([asked(), heard]).toEqual([[NEXT, NEXT], {}]);
    contents.finish();
    await pass();
    expect(heard.report?.about).toContain(`URL: ${NEXT}`);
    expect(heard.report?.about).not.toContain("did not load");
  });

  it("goes on if the page before crashes while the order is prepared", async () => {
    contents.busy = true;
    const heard = open(NEXT);
    await pass(500);
    expect(asked()).toEqual([]);
    contents.busy = false;
    contents.crash();
    // An empty page takes the place first: only a page can be worked with.
    await pass(4000);
    expect([asked(), heard]).toEqual([["about:blank"], {}]);
    contents.finish();
    await pass(300);
    expect(asked()).toEqual(["about:blank", NEXT]);
    contents.finish();
    await pass();
    expect(heard.report?.about).toContain(`URL: ${NEXT}`);
  });

  it("tells of a crash only the order that has met it", async () => {
    contents.crash();
    const file = open(`${NEXT}x.zip`);
    await pass(300);
    contents.finish();
    await pass(300);
    expect(asked()).toEqual(["about:blank", `${NEXT}x.zip`]);
    contents.begin();
    page.answered("page");
    page.downloads([`${NEXT}x.zip`]);
    contents.stop();
    await pass();
    const next = order({ do: "log", kind: "console" });
    await pass();
    for (const { report } of [file, next]) {
      expect(report?.about).toContain("URL: about:blank");
      expect(report?.about).not.toContain("crashed");
    }
  });

  it("says why there is no page also after a crash while the order is prepared", async () => {
    contents.busy = true;
    const heard = open(NEXT);
    await pass(500);
    contents.busy = false;
    contents.crash();
    await pass(4000);
    contents.finish();
    await pass(300);
    expect(asked()).toEqual(["about:blank", NEXT]);
    contents.begin();
    page.answered("none");
    contents.stop();
    await pass();
    expect(asked()).toHaveLength(2);
    expect(heard.report?.about).toContain("The page before has crashed");
    const next = order({ do: "log", kind: "console" });
    await pass();
    expect(next.report?.about).toBe("URL: about:blank\nTitle: ");
  });

  it("says why there is no page also if it has waited while the page before crashed", async () => {
    contents.busy = true;
    const action = order({ do: "read" });
    const heard = open(NEXT);
    await pass(PREPARED);
    contents.busy = false;
    contents.crash();
    await pass(300);
    contents.finish();
    await pass(300);
    contents.begin();
    page.answered("none");
    contents.stop();
    await pass();
    expect(action.problem).toBe(CRASHED);
    expect(heard.report?.about).toContain("The page before has crashed");
  });

  it("leaves nothing of a crash to the next order if it ends without an answer", async () => {
    contents.busy = true;
    const heard = open(NEXT);
    await pass(500);
    contents.busy = false;
    contents.crash();
    await pass(4000);
    contents.finish();
    await pass(300);
    expect(asked()).toEqual(["about:blank", NEXT]);
    contents.goes = true;
    await pass(21_000);
    expect(heard.report?.failure).toContain("has not answered in 20 seconds");
    contents.goes = false;
    const next = open(HOME);
    await pass(300);
    contents.finish();
    await pass();
    expect(next.report?.about).toBe(`URL: ${HOME}\nTitle: `);
  });

  it("goes on if it still waits for the action that the crash has ended", async () => {
    contents.busy = true;
    const action = order({ do: "read" });
    const heard = open(NEXT);
    await pass(PREPARED);
    contents.busy = false;
    contents.crash();
    await pass(300);
    expect([action.problem, heard]).toEqual([CRASHED, {}]);
    contents.finish();
    await pass(300);
    contents.finish();
    await pass();
    expect(heard.report?.about).toContain(`URL: ${NEXT}`);
  });

  it("goes on if a server of the computer has not answered yet", async () => {
    const heard = open("localhost:3000");
    await pass(50);
    contents.refuse("ERR_CONNECTION_REFUSED");
    await pass(200);
    contents.crash();
    await pass();
    expect([asked().length, heard]).toEqual([2, {}]);
  });

  it("goes on if the page before crashes when it is asked to go, and nothing more is told", async () => {
    const heard = open(NEXT);
    await pass(50);
    contents.goes = true;
    contents.crash();
    await pass(2000);
    expect([asked(), heard]).toEqual([[NEXT, NEXT], {}]);
    contents.goes = false;
    contents.finish();
    await pass();
    expect(heard.report?.about).toContain(`URL: ${NEXT}`);
  });

  it("says why there is no page if none comes", async () => {
    const heard = open(NEXT);
    await pass(50);
    for (let round = 0; round < 4; round++) {
      contents.begin();
      contents.crash();
      contents.stop();
      await pass();
    }
    expect(heard.report?.about).toMatch(/did not load: .*crashed/);
    expect(asked()).toHaveLength(4);
  });

  it("ends with its own page once that was shown, also if the user opens another one", async () => {
    const heard = open(NEXT);
    await pass(50);
    contents.show();
    await pass(200);
    expect(heard).toEqual({});
    page.leave({ address: HOME });
    contents.crash();
    await pass(AT_ONCE);
    expect(heard).toEqual({ problem: CRASHED });
  });
});

it.each<Command>([
  { do: "open", url: "back" },
  { do: "open", url: "reload" },
  { do: "read" },
  { do: "evaluate", code: "1" },
])("ends %o at once if the page crashes, also while the user opens an address", async (command) => {
  // Whatever it is that takes so long.
  contents.goes = true;
  contents.busy = command.do !== "open";
  const heard = order(command);
  await pass(PREPARED);
  expect(heard).toEqual({});
  page.leave({ address: NEXT });
  contents.crash();
  await pass(AT_ONCE);
  expect(heard).toEqual({ problem: CRASHED });
});
