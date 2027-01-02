import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Frame } from "playwright-core";
import { beforeAll, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { signedIn } from "./browsing";
import { startStage, until } from "./harness";

const stage = await startStage("page-tab", signedIn);
let chat: Tab;
const HTML = "<h1>Числа</h1><p id=w></p><script>w.textContent = innerWidth + 'x' + innerHeight</script>";

const shown = () => stage.page.locator(".shown");
const view = () => stage.page.locator(".page-view");
const pages = async () => (await stage.call("getState")).tabs.filter(({ kind }) => kind === "page");
const kept = () => {
  const folder = join(stage.dataDir, "pages");
  return existsSync(folder) ? readdirSync(folder) : [];
};
async function inTab(): Promise<Frame> {
  return until("the page", async () => (await view().locator("iframe").elementHandle())?.contentFrame());
}
const words = async () => {
  const frame = await inTab();
  return until("its words", () => frame.evaluate(() => document.querySelector("h1")?.textContent));
};

beforeAll(async () => {
  chat = await stage.call("openChat", stage.project.id, {});
  const input = JSON.stringify({ html: HTML, title: "Numbers" });
  await stage.call("chatSend", chat.id, { text: `show page ${input}`, images: [] });
  await shown().waitFor({ timeout: 20_000 });
});

it("opens a page of a chat in a tab, as large as the tab", async () => {
  await shown().getByRole("button", { name: "Open in a tab" }).click();
  expect(await words()).toBe("Числа");
  const frame = await inTab();
  const [width, height] = (await frame.evaluate(() => document.querySelector("#w")?.textContent ?? "")).split("x");
  const box = await view().boundingBox();
  expect(Number(height)).toBeGreaterThan(500);
  expect(Math.abs(Number(width) - (box?.width ?? 0))).toBeLessThan(2);
  await stage.page.getByRole("button", { name: "Close Numbers" }).waitFor();
  await stage.shot("page-tab");
});

it("shows the same tab when the page is opened again", async () => {
  await stage.call("setActiveTab", stage.project.id, chat.id);
  await shown().getByRole("button", { name: "Open in a tab" }).click();
  await view().waitFor();
  expect(await pages()).toHaveLength(1);
});

it("stays after the chat is closed and after a restart", async () => {
  await stage.call("closeTab", chat.id);
  await stage.app.close();
  await stage.start();
  expect(await words()).toBe("Числа");
});

it("leaves nothing behind when it is closed", async () => {
  expect(kept()).toHaveLength(1);
  const [tab] = await pages();
  await stage.call("closeTab", tab.id);
  expect(kept()).toEqual([]);
  expect(stage.problems).toEqual([]);
});
