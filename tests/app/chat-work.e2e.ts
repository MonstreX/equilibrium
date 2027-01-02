import assert from "node:assert/strict";
import { expect, it } from "vitest";
import type { ChatTab, Settings } from "../../src/shared/types";
import { startStage, until } from "./harness";

const stage = await startStage("chat-work");
const { page, app } = stage;
const resize = async (width: number, height: number) => {
  const size = [width, height] as const;
  await app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0].setSize(...to), size);
  await page.waitForTimeout(300);
};
const field = () => page.getByRole("textbox", { name: "Message", exact: true });
const log = () => page.getByRole("log");
const change = (settings: Partial<Settings>) => stage.call("updateSettings", settings);
const now = () => page.locator(".work-line:has(.work-line__word)");
const worked = () => log().getByText(/^Worked for \d+s · \d+:\d\d/);
let chat: ChatTab;
const idle = () => until("the agent rests", async () => (await stage.tabState(chat)) === "idle");
async function say(text: string): Promise<void> {
  await field().fill(text);
  await page.keyboard.press("Enter");
}
const boxOf = async (selector: string) => {
  const box = await page.locator(selector).last().boundingBox();
  assert(box, selector);
  return { ...box, right: box.x + box.width, bottom: box.y + box.height };
};
const colorOf = (selector: string, part?: string) =>
  page
    .locator(selector)
    .last()
    .evaluate((element, part) => getComputedStyle(element, part).color, part);

it("says at the end of the conversation how long the agent works, and keeps the time below the answer", async () => {
  chat = (await stage.newSession("Claude Code")) as ChatTab;
  await say("slow");
  await now()
    .getByText(/^[1-9]s · Esc stops$/)
    .waitFor();
  assert.equal(await page.locator(".working").count(), 0);
  // Right below the last words, and not at the field far away from them.
  const [last, line] = [await boxOf(".chat__items > :nth-last-child(2)"), await boxOf(".work-line")];
  expect(line.y).toBeGreaterThanOrEqual(last.bottom);
  expect(line.y - last.bottom).toBeLessThan(30);
  expect(Math.abs(line.x - last.x)).toBeLessThan(2);
  await stage.shot("chat-work-now");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await idle();
  await now().waitFor({ state: "detached" });

  await say("many");
  await until("the answer", async () => (await worked().count()) >= 1);
  await idle();
  const fold = log().getByRole("button", { name: /^Worked for/ });
  const actions = () => log().locator(".tool-group").count();
  const text = () => log().locator(".answer").count();
  const [before, said] = [await actions(), await text()];
  expect(before).toBeGreaterThan(0);
  await stage.shot("chat-work-done");
  // A click takes the actions away, and nothing of what was said.
  await fold.last().click();
  expect(await actions()).toBeLessThan(before);
  expect(await text()).toBe(said);
  await stage.shot("chat-work-folded");
  await fold.last().click();
  expect(await actions()).toBe(before);
});

it("keeps the line in view while the user reads what was said before", async () => {
  await resize(1000, 500);
  await say("slow");
  await now().waitFor();
  await log().evaluate((list) => list.scrollTo({ top: 0 }));
  await page.waitForTimeout(300);
  const [line, list] = [await boxOf(".work-line:has(.work-line__word)"), await boxOf(".chat__items")];
  expect(await log().evaluate((list) => list.scrollTop)).toBe(0);
  expect(line.y + 15).toBeLessThan(list.bottom);
  expect(Math.abs(line.bottom - list.bottom)).toBeLessThan(2);
  await stage.shot("chat-work-scrolled");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await idle();
});

it("shows the sign at the left instead, in every kind", async () => {
  await change({ chatWork: "loader" });
  await until("no line", async () => (await worked().count()) === 0);
  await say("slow");
  await page.locator(".working .snake").waitFor();
  const size = (await boxOf(".working")).width;
  for (const kind of ["ring", "balls"] as const) {
    await change({ chatLoader: kind });
    await page.locator(`.working .loader--${kind}`).waitFor();
    expect((await boxOf(".working")).width).toBe(size);
    await stage.shot(`chat-work-${kind}`);
  }
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await idle();
  await change({ chatWork: "line", chatLoader: "squares" });
});

it("gives the text its colours, or one colour", async () => {
  const table = "| what | before |\n|---|---|\n| list | `840 ms` |";
  const list = "1. **Read** once\n2. Keep `it`";
  await say(
    `answer ## The **cause**\n\nIt was read **always**, now *later* in \`listing.ts\`.\n\n${list}\n\n${table}\n\n> As before.`,
  );
  await log().locator(".markdown th").first().waitFor();
  await idle();
  const parts = [".markdown h2", ".markdown p strong", ".markdown .inline-code", ".markdown th", ".markdown p em"];
  const colors = async () => Promise.all(parts.map((part) => colorOf(`.chat__items ${part}`)));
  const plain = await colorOf(".chat__items .answer");
  for (const color of await colors()) expect(color).not.toBe(plain);
  expect(await colorOf(".chat__items .markdown li", "::marker")).not.toBe(plain);
  // Inside of a heading there is one colour.
  expect(await colorOf(".chat__items .markdown h2 strong")).toBe(await colorOf(".chat__items .markdown h2"));
  await stage.shot("chat-colors");
  await change({ theme: "paper" });
  await page.waitForTimeout(200);
  await stage.shot("chat-colors-light");
  await change({ theme: "system", chatColors: "plain" });
  await until("one colour", async () => new Set(await colors()).size === 1);
  await change({ chatColors: "colored" });
});

it("is as wide as the user wants it, up to 90 % of the window", async () => {
  await resize(1800, 800);
  const widthOf = async (chatWidth: number) => {
    await change({ chatWidth });
    await page.waitForTimeout(150);
    const [text, list] = [await boxOf(".composer__text"), await boxOf(".composer")];
    return { text: text.width, part: text.width / list.width };
  };
  const usual = await widthOf(0);
  expect((await widthOf(-20)).text / usual.text).toBeCloseTo(0.8, 2);
  const half = await widthOf(50);
  const widest = await widthOf(100);
  expect(widest.part).toBeCloseTo(0.9, 2);
  expect(half.text).toBeCloseTo((usual.text + widest.text) / 2, 0);
  await stage.shot("chat-width-widest");
  // The conversation goes with the field, also in a small window, where it is never narrower than the usual one.
  const isSame = async () => {
    const [text, message] = [await boxOf(".composer__text"), await boxOf(".question")];
    expect(Math.abs(text.x - message.x)).toBeLessThan(2);
    expect(Math.abs(text.right - message.right)).toBeLessThan(2);
  };
  await isSame();
  await resize(900, 700);
  const small = await widthOf(100);
  await isSame();
  expect(small.text).toBeGreaterThanOrEqual((await widthOf(0)).text);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const window = page.getByRole("dialog", { name: "Settings" });
  await window.getByRole("button", { name: "Chat", exact: true }).click();
  const slider = window.getByRole("slider", { name: "Width of the chat" });
  await slider.scrollIntoViewIfNeeded();
  await window.getByText("usual", { exact: true }).waitFor();
  await slider.press("End");
  await window.getByText("90 % of the window").waitFor();
  await stage.shot("settings-chat-width");
  await slider.press("Home");
  await window.getByText("narrower by 20 %").waitFor();
  await until("the setting", async () => (await stage.call("getState")).settings.chatWidth === -20);
  await page.keyboard.press("Escape");
  assert.deepEqual(stage.problems, []);
});
