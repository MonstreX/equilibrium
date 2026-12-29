import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { Pair, shop, signedIn } from "./browsing";
import { startStage, until } from "./harness";

/** A page crashes while another one is being opened. Addresses of another site get a process of their own. */
const server = await shop(() => ({
  "/pay": `<title>Pay</title><input aria-label="Name">`,
  "/slow": `<title>Slow</title><script>addEventListener("beforeunload", () => {
      for (const end = Date.now() + 1500; Date.now() < end; );
    })</script>`,
}));
const { port, local: LOCAL } = server;
const HOSTS = ["localhost", "127.0.0.1"];
afterAll(() => server.close());

const stage = await startStage("browser-crash", signedIn);
let chat: Tab;
let tab: Tab;
const pair = new Pair(stage, LOCAL);
const { agent, show } = pair;
beforeAll(async () => {
  ({ chat, tab } = await pair.open());
});
beforeEach(async () => {
  await show(chat);
});

/** Opens a page that crashes so long after this. */
const crashSoon = async (url: string, wait: number) => {
  await agent.use("open", { url });
  await stage.app.evaluate(
    ({ webContents }, [address, ms]) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === address);
      setTimeout(() => page?.forcefullyCrashRenderer(), ms);
    },
    [url, wait] as const,
  );
};

it.each([
  ["while it is being left", LOCAL, 0],
  ["when it is asked whether it may be left", `${LOCAL}slow`, 300],
])("opens the address of the user if the page before crashes %s", async (_when, from, wait) => {
  for (const host of [...HOSTS, ...HOSTS]) {
    await crashSoon(from, wait);
    await stage.call("browserNavigate", tab.id, `http://${host}:${port}/pay`);
    await until("the next page", async () => {
      const state = await stage.call("browserState", tab.id);
      return state?.title === "Pay" && !state.loading && state.error === undefined;
    });
  }
});

it("answers an agent with the page it has opened, although the one before crashes meanwhile", async () => {
  for (const host of HOSTS) {
    await agent.use("open", { url: LOCAL });
    await stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      page?.once("did-start-navigation", () => page.forcefullyCrashRenderer());
    }, LOCAL);
    const answer = await agent.use("open", { url: `http://${host}:${port}/pay` });
    expect(answer).toContain("Title: Pay");
    expect(answer).not.toMatch(/crashed|did not load|still loading/);
    expect(await agent.use("read")).toContain("Name");
  }
});

it("has met no error of its own", async () => {
  assert.deepEqual(await pair.failures(), []);
});
