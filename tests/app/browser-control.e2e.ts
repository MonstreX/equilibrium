import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { BUTTON, Pair, shop, signedIn } from "./browsing";
import { startStage, until } from "./harness";

/** Who has the page in the hand: the agent or the user. */
const server = await shop(() => ({
  // A picture that makes its page load for ever.
  "/slow": `<title>Slow</title><body style="margin:0">${BUTTON}<img src="/never">`,
  "/inner": `<body style="margin:0;background:#0a0">${BUTTON}<input>`,
  "/own": `<title>Own</title><body style="margin:0"><iframe src="/inner" width="300" height="100"></iframe>`,
  "/popups": `<title>Popups</title><script>setInterval(() => open("/"), 200)</script>`,
}));
const { requests, local: LOCAL } = server;
afterAll(() => server.close());

const stage = await startStage("browser-control", signedIn);
const { project } = stage;
let chat: Tab;
let tab: Tab;
const pair = new Pair(stage, LOCAL);
const { agent, boxes, button, go, inPage, loaded, show } = pair;

beforeAll(async () => {
  ({ chat, tab } = await pair.open());
});
beforeEach(async () => {
  await show(chat);
});

it("answers message boxes itself while the agent acts, and leaves them to the user afterwards", async () => {
  await agent.use("open", { url: LOCAL });
  expect(await agent.use("evaluate", { code: "alert('stop'); confirm('sure?')" })).toMatch(
    /false[\s\S]*\(alert\): stop[\s\S]*\(confirm\): sure\?/,
  );
  // Nothing has appeared on the screen of the user.
  assert.deepEqual(await boxes(), []);
  await agent.rests();
  assert.equal(await inPage("confirm('Delete the file?')"), true);
  await show(tab);
  await inPage("alert('Only for the user')");
  assert.deepEqual(await boxes(), ["Delete the file?", "Only for the user"]);
  const later = await agent.use("evaluate", { code: "1 + 1" });
  expect(later).toContain("2");
  expect(later).not.toContain("message box");
});

it("keeps the size of the screen after the answer, without the rest of the hold on the page", async () => {
  await agent.use("resize", { width: 390, height: 844 });
  await agent.rests();
  assert.equal(await inPage("innerWidth"), 390);
  assert.equal(await inPage("confirm('Small?')"), true);
  assert.deepEqual(await boxes(), ["Small?"]);
  await show(tab);
  await button("Back to the real size").click();
  await until("the real size", async () => Number(await inPage("innerWidth")) > 390);
});

it("stops an action that still waits for the page when the user takes the control", async () => {
  await show(tab);
  await stage.call("browserNavigate", tab.id, `${LOCAL}slow`);
  await until("the slow page", async () => (await stage.call("browserState", tab.id))?.title === "Slow");
  await agent.start("click", { x: 50, y: 30 });
  await stage.page.getByText("An agent is using the browser").waitFor({ timeout: 15_000 });
  await button("Take control").click();
  expect(await agent.answer()).toContain("The user has taken control");
  await stage.page.waitForTimeout(6000);
  expect(requests).not.toContain("localhost/clicked/slow");
  // The next message gives the browser back.
  await agent.use("click", { x: 50, y: 30 }, 25_000);
  await until("the click", async () => requests.includes("localhost/clicked/slow"));
});

it("frees the page from an endless script when the user takes the control", async () => {
  await go("", "Shop");
  await loaded();
  await show(tab);
  await agent.start("evaluate", { code: "for (;;);" });
  await stage.page.getByText("An agent is using the browser").waitFor();
  await stage.page.waitForTimeout(500);
  await button("Take control").click();
  expect(await agent.answer()).toContain("The user has taken control");
  assert.equal(await inPage("1 + 1"), 2);
});

it("takes a picture of a hidden page with a frame at the first try", async () => {
  await agent.use("open", { url: `${LOCAL}own` });
  const began = Date.now();
  expect(await agent.use("screenshot")).toMatch(/\[image \d{4,}\]/);
  expect(Date.now() - began).toBeLessThan(8000);
  expect(await agent.use("read")).toContain(`not shown here. Open their addresses to read it: ${LOCAL}inner`);
});

it("lets no page open tabs without a click", async () => {
  const count = async () => (await stage.call("getState")).tabs.length;
  const before = await count();
  await go("popups", "Popups");
  await stage.page.waitForTimeout(2000);
  assert.equal(await count(), before);
  await go("", "Shop");
});

it("opens the settings also from inside of a page, and keeps messages above it", async () => {
  await show(tab);
  await stage.app.evaluate(({ webContents }, url) => {
    const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
    page?.sendInputEvent({ type: "keyDown", keyCode: ",", modifiers: ["control"] });
    page?.sendInputEvent({ type: "keyUp", keyCode: ",", modifiers: ["control"] });
  }, LOCAL);
  await stage.page.getByRole("dialog").getByRole("heading", { name: "Settings" }).waitFor();
  await stage.page.keyboard.press("Escape");
  const top = () =>
    stage.app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((candidate) => candidate.isVisible());
      return window?.contentView.children.at(-1)?.getBounds().y;
    });
  const usual = await until("the page", top);
  await stage.page.getByRole("textbox", { name: "Address" }).fill("file:///C:/a");
  await stage.page.getByRole("textbox", { name: "Address" }).press("Enter");
  const toast = await stage.page.locator(".toast").boundingBox();
  assert(toast);
  await until("room for the message", async () => Number(await top()) >= Math.floor(toast.y + toast.height));
  await button("Close message").click();
  await until("the usual place", async () => (await top()) === usual);
});

it("closes a tab whose address is still being tried without a failure", async () => {
  for (const pause of [100, 400, 900]) {
    const own = await stage.call("openBrowser", project.id, "localhost:1");
    await until("the first try", async () => (await stage.call("browserState", own.id))?.loading);
    await stage.page.waitForTimeout(pause);
    await stage.call("closeTab", own.id);
  }
  const loading = await stage.call("openBrowser", project.id, `${LOCAL}never`);
  await until("the page on its way", async () => (await stage.call("browserState", loading.id))?.loading);
  await stage.call("closeTab", loading.id);
  await stage.page.waitForTimeout(3000);
  assert.deepEqual(await pair.failures(), []);
});

it("gives the page back to the user when the core fails during an action", async () => {
  await go("", "Shop");
  await agent.start("evaluate", { code: "for (;;);" });
  await until("the agent", async () => (await stage.call("browserAgents")).driven.length > 0);
  await stage.page.waitForTimeout(1000);
  const core = await stage.corePid();
  await stage.record();
  process.kill(core, "SIGKILL");
  await until("a new core", async () => (await stage.corePid().catch(() => core)) !== core);
  // The interface is loaded anew with it.
  await stage.page.waitForFunction(() => !("printed" in window));
  await stage.page.waitForSelector(".workspace");
  await go("own", "Own");
  await until("the page without the protocol", () =>
    stage.app.evaluate(({ webContents }, url) => {
      const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
      return page?.debugger.isAttached() === false;
    }, `${LOCAL}own`),
  );
  await boxes();
  assert.equal(await inPage("confirm('Really?')"), true);
  assert.deepEqual(await boxes(), ["Really?"]);
});
