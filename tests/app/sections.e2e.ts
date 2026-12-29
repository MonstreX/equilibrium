import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "playwright-core";
import { expect, it } from "vitest";
import { SHELL, startStage, until } from "./harness";

const stage = await startStage("sections", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project } = stage;
writeFileSync(join(stage.folder, "code.ts"), "const one = 1;\n");

const settings = async () => (await stage.call("getState")).settings;
/** The sizes of the interface, the chats, the terminals and the code. */
async function sizes(): Promise<number[]> {
  const { uiFontSize, chatFontSize, terminalFontSize, monoFontSize } = await settings();
  return [uiFontSize, chatFontSize, terminalFontSize, monoFontSize];
}
const areNow = (what: string, wanted: number[]) => until(what, async () => String(await sizes()) === String(wanted));
const height = (place: Locator) => place.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
const fontOf = (place: Locator) => place.evaluate((element) => getComputedStyle(element).fontFamily);

const projects = page.locator(".sidebar");
const files = page.locator(".side-panel");
const chat = page.locator(".composer__text");
const terminal = page.locator(".terminal-view:not([hidden])");
const editor = page.locator(".file-view__text, .file-view__field").first();
let chatId: string;

/** Turns the wheel with Ctrl over a place; one step up is one step larger. */
async function turn(place: Locator, steps: number): Promise<void> {
  await place.hover();
  await page.keyboard.down("Control");
  for (let step = 0; step < Math.abs(steps); step++) await page.mouse.wheel(0, steps > 0 ? -100 : 100);
  await page.keyboard.up("Control");
}

it("changes only the section under the mouse pointer with the wheel", async () => {
  chatId = (await stage.call("openChat", project.id, {})).id;
  await chat.waitFor();
  await turn(chat, 4);
  await areNow("the larger chat", [13, 17, 13, 13]);
  expect(await Promise.all([chat, projects, files].map(height))).toEqual([17, 13, 13]);
  await stage.shot("sections-chat");
  // The panels at the sides are the interface.
  await turn(projects, -1);
  await areNow("the smaller interface", [12, 17, 13, 13]);
  expect(await Promise.all([chat, projects, files].map(height))).toEqual([17, 12, 12]);
});

it("does the same with the keys, wherever the focus is", async () => {
  await chat.focus();
  await files.hover();
  await page.keyboard.press("Control+Equal");
  await areNow("the interface", [13, 17, 13, 13]);
  await chat.hover();
  await page.keyboard.press("Control+Digit0");
  await areNow("the usual size of the chat", [13, 13, 13, 13]);
});

it("tells the terminal from the editor", async () => {
  await stage.showTab(await stage.openShell(project, SHELL));
  await turn(terminal, 5);
  await areNow("the larger terminal", [13, 13, 18, 13]);
  expect(await height(terminal.locator(".command-field__text"))).toBe(18);
  await stage.call("openFile", project.id, "code.ts");
  await editor.waitFor();
  expect(await height(editor)).toBe(13);
  await turn(editor, 2);
  await areNow("the larger editor", [13, 13, 18, 15]);
  await stage.shot("sections-editor");
});

it("has a font and a size for every section in the settings", async () => {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  await field("Chat: font").fill("Verdana");
  await field("Chat: size").fill("20");
  await field("Terminal: font").fill("Consolas");
  await areNow("the larger chat", [13, 20, 18, 15]);
  await stage.shot("sections-settings");
  // The dialog is a part of the interface, also for the wheel, and its field shows the new size.
  await turn(page.getByRole("dialog").locator(".settings__title"), 1);
  await areNow("the interface", [14, 20, 18, 15]);
  assert.equal(await field("Interface: size").inputValue(), "14");
  await page.getByRole("button", { name: "Reset: Editor and code" }).click();
  await areNow("the usual size of the code", [14, 20, 18, 13]);
  assert.equal(await field("Editor and code: size").inputValue(), "13");
  await page.keyboard.press("Escape");
  await stage.call("setActiveTab", project.id, chatId);
  await chat.waitFor();
  expect(await height(chat)).toBe(20);
  expect(await fontOf(chat)).toMatch(/^"?Verdana/);
  expect(await fontOf(projects)).not.toMatch(/Verdana/);
  await stage.shot("sections-fonts");
});

it("keeps all of it over a restart", async () => {
  const before = await settings();
  await stage.app.close();
  await stage.start();
  expect(await settings()).toEqual(before);
  expect(before).toMatchObject({ chatFont: "Verdana", chatFontSize: 20, terminalFont: "Consolas", uiFontSize: 14 });
  await until("the size of the chat", async () => (await height(stage.page.locator(".composer__text"))) === 20);
});

it("takes over the sizes from before, and nothing in a chat gets smaller", async () => {
  await stage.app.close();
  const file = join(stage.dataDir, "state.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  const { chatFont, chatFontSize, terminalFont, terminalFontSize, ...before } = saved.settings;
  writeFileSync(file, JSON.stringify({ ...saved, settings: { ...before, zoom: 1, uiFontSize: 13, monoFontSize: 15 } }));
  await stage.start();
  await areNow("the sizes from before", [13, 15, 15, 15]);
  const field = stage.page.locator(".composer__text");
  await field.fill("see\n```js\nconst a = 1;\n```");
  await field.press("Control+Enter");
  await field.press("Enter");
  const code = stage.page.locator(".code__text").last();
  await code.waitFor();
  // As large as when it followed the size of the code: 0.92 of it.
  expect(await height(code)).toBeCloseTo(13.8, 2);
  expect(await height(field)).toBe(15);
  expect(await height(stage.page.locator(".sidebar"))).toBe(13);
  assert.deepEqual(stage.problems, []);
});
