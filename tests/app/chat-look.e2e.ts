import assert from "node:assert/strict";
import { expect, it } from "vitest";
import type { ChatTab, Settings } from "../../src/shared/types";
import { startStage, until } from "./harness";

const stage = await startStage("chat-look");
const { page } = stage;
const field = () => page.getByRole("textbox", { name: "Message", exact: true });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const log = () => page.getByRole("log");
const waiting = () => page.getByRole("list", { name: "Messages that are not sent yet" });
const change = (settings: Partial<Settings>) => stage.call("updateSettings", settings);
let chat: ChatTab;
const idle = () => until("the agent rests", async () => (await stage.tabState(chat)) === "idle");
async function say(text: string): Promise<void> {
  await field().fill(text);
  await page.keyboard.press("Enter");
}
const boxOf = async (selector: string) => {
  const box = await page.locator(selector).last().boundingBox();
  assert(box, selector);
  return { ...box, right: box.x + box.width, bottom: box.y + box.height, middle: box.x + box.width / 2 };
};
const styleOf = (selector: string, name: string) =>
  page
    .locator(selector)
    .last()
    .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), name);

it("begins with a footer over the whole width, quiet lines and limits in the middle of the status bar", async () => {
  chat = (await stage.newSession("Claude Code")) as ChatTab;
  await say("many");
  await log().locator(".tool-group__line").waitFor();
  await idle();
  const [own, bottom, list, text] = await Promise.all(
    [".question", ".composer", ".chat__items", ".composer__text"].map(boxOf),
  );
  expect(Math.abs(bottom.width - list.width)).toBeLessThan(2);
  // The message and the field are as wide as each other, and below each other.
  expect(Math.abs(own.x - text.x)).toBeLessThan(2);
  expect(Math.abs(own.right - text.right)).toBeLessThan(2);
  const [bar, usage] = [await boxOf(".status-bar"), await boxOf(".status-bar .usage")];
  expect(Math.abs(bar.middle - usage.middle)).toBeLessThan(6);
  expect(await page.locator(".composer .usage").count()).toBe(0);
  expect(await styleOf(".tool-group__line", "border-top-width")).toBe("0px");
  // The arrow stands behind the words, and what is opened comes below them.
  const [words, arrow] = [await boxOf(".tool-group__line > span"), await boxOf(".tool-group__line > .chevron")];
  expect(arrow.x).toBeGreaterThanOrEqual(words.right);
  await log().locator(".tool-group__line").click();
  await log().locator(".tool-card__line").first().click();
  expect((await boxOf(".tool-group__items")).y).toBeGreaterThanOrEqual(words.bottom);
  await stage.shot("chat-look");
  // Below the message, without a change of any height.
  const before = (await boxOf(".question")).height;
  await page.locator(".question").hover();
  await page.locator(".question .said").waitFor({ state: "visible" });
  expect(await page.locator(".question .said").innerText()).toMatch(/^\w{3} \d+, \d+:\d\d/);
  const [message, signs, said, copy] = await Promise.all(
    [".question", ".question .signs", ".question .said", ".question .signs .copy-button"].map(boxOf),
  );
  expect(message.height).toBe(before);
  expect(signs.y).toBeGreaterThanOrEqual(message.bottom - 1);
  expect(copy.x).toBeGreaterThanOrEqual(said.right);
  expect(Math.abs(copy.right - message.right)).toBeLessThan(3);
});

it("keeps a message in the field until it is sent, and gives it back to be changed", async () => {
  await change({ duringWork: "queue" });
  await say("slow");
  await until("the agent works", async () => (await stage.tabState(chat)) === "working");
  await say("first thought");
  await waiting().getByText("queued").waitFor();
  expect(await field().getAttribute("placeholder")).toBe("first thought");
  expect(await field().inputValue()).toBe("");
  expect(await log().getByText("first thought").count()).toBe(0);
  // What can be done with it stands right below its words.
  expect((await boxOf(".waiting")).bottom).toBeLessThanOrEqual((await boxOf(".composer__bar")).y);
  await stage.shot("chat-look-waiting");
  // Another message can be written at once: the one that waits makes room.
  await field().pressSequentially("se");
  await waiting().getByText("first thought", { exact: true }).waitFor();
  await field().fill("");
  await button("Change").click();
  await until("the text", async () => (await field().inputValue()) === "first thought");
  await waiting().waitFor({ state: "detached" });
  await say("better thought");
  await waiting().waitFor();
  await say("and another");
  await until("two that wait", async () => (await waiting().getByRole("listitem").count()) === 2);
  await stage.shot("chat-look-two");
  await change({ chatWaiting: "feed" });
  await log().getByText("better thought").waitFor();
  expect(await waiting().count()).toBe(0);
  await change({ chatWaiting: "row" });
  await waiting().getByText("better thought").waitFor();
  await button("Stop").click();
  await log().getByText("got: and another").waitFor();
  expect(await log().innerText()).not.toContain("first thought");
  await waiting().waitFor({ state: "detached" });
  await idle();
  await change({ duringWork: "answer", chatWaiting: "field" });
});

it("changes every part of the look at once by the settings", async () => {
  await button("Settings").click();
  const window = page.getByRole("dialog", { name: "Settings" });
  await window.getByRole("button", { name: "Chat", exact: true }).click();
  const pick = async (name: string, value: string) => {
    await window.getByRole("combobox", { name, exact: true }).selectOption({ label: value });
    await page.waitForTimeout(100);
  };
  await window.getByRole("combobox", { name: "A message that is not sent yet" }).scrollIntoViewIfNeeded();
  await stage.shot("settings-chat-style");
  const background = await styleOf(".question", "background-color");
  await window.getByRole("radio", { name: "Rose" }).check();
  await until("the colour", async () => (await styleOf(".question", "background-color")) !== background);
  await pick("Your messages", "At the right");
  const [own, list] = [await boxOf(".question"), await boxOf(".composer__text")];
  expect(own.x).toBeGreaterThan(list.x + 50);
  expect(Math.abs(own.right - list.right)).toBeLessThan(2);
  await pick("Your messages", "At the left");
  expect(Math.abs((await boxOf(".question")).x - list.x)).toBeLessThan(2);
  await pick("Look of your messages", "Only the color of the text");
  expect(await styleOf(".question", "box-shadow")).toBe("none");
  await pick("Look of your messages", "Bubble");
  expect(Number.parseFloat(await styleOf(".question", "border-top-left-radius"))).toBeGreaterThan(5);
  await pick("Around opened actions", "Cards");
  expect(await styleOf(".tool-group__line", "border-top-width")).toBe("1px");
  await pick("Part with the input field", "Block with a frame");
  expect((await boxOf(".composer")).width).toBeLessThan((await boxOf(".chat__items")).width - 10);
  await pick("Part with the input field", "Footer with a field");
  await pick("Time and the button to copy", "Always");
  expect(await styleOf(".signs", "opacity")).toBe("1");
  // Also those of the shortest message are whole, whatever its side.
  for (const side of ["At the left", "At the right"]) {
    await pick("Your messages", side);
    const edges = await log().evaluate((list) => {
      const all = [...list.querySelectorAll(".signs")].map((one) => one.getBoundingClientRect());
      const { left, right } = list.getBoundingClientRect();
      return Math.min(...all.flatMap((box) => [box.left - left, right - box.right]));
    });
    expect(edges, side).toBeGreaterThan(0);
  }
  await pick("Limits and context of the open tab", "Bars with names");
  await page.locator(".status-bar .usage__name", { hasText: "Context" }).waitFor();
  await pick("Limits and context of the open tab", "Only numbers");
  expect(await page.locator(".status-bar .usage__track").count()).toBe(0);
  await pick("Limits and context of the open tab", "In the chat, below the input field");
  await page.locator(".composer .usage__part--context").waitFor();
  expect(await page.locator(".status-bar .usage").count()).toBe(0);
  const usual = (await boxOf(".composer__text")).width;
  await window.getByRole("slider", { name: "Width of the chat" }).press("End");
  await page.waitForTimeout(100);
  expect((await boxOf(".composer__text")).width).toBeGreaterThanOrEqual(usual);
  const size = Number.parseFloat(await styleOf(".composer__text", "font-size"));
  await pick("Text", "Larger");
  expect(Number.parseFloat(await styleOf(".composer__text", "font-size"))).toBeGreaterThan(size);
  const gap = Number.parseFloat(await styleOf(".chat__items", "row-gap"));
  await pick("Distances", "Wide");
  expect(Number.parseFloat(await styleOf(".chat__items", "row-gap"))).toBeGreaterThan(gap);
  await page.keyboard.press("Escape");
  await stage.shot("chat-look-other");
  // Nothing is wider than the window.
  expect(await log().evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
  assert.deepEqual(stage.problems, []);
});
