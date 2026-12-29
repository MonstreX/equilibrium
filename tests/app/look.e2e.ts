import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import { SHELL, startStage, until } from "./harness";

const stage = await startStage("look");
const { page } = stage;
const file = join(stage.dataDir, "theme.json");
/** Windows may still hold the file that the browser has just saved. */
const otherFile = join(stage.dataDir, "other-theme.json");

const button = (name: string | RegExp) => stage.page.getByRole("button", { name, exact: true });
const field = (name: string) => stage.page.getByLabel(name, { exact: true });
const settings = async () => (await stage.call("getState")).settings;
const variable = (name: string) =>
  stage.page.evaluate((key) => getComputedStyle(document.documentElement).getPropertyValue(key), name);

async function openDialog(): Promise<void> {
  await button("Settings").click();
  await button("Appearance").click();
}

it("changes a colour at once, in a copy of the built-in theme", async () => {
  await stage.showTab(await stage.openShell(stage.project, SHELL));
  await openDialog();
  await field("Background").fill("#102030");
  await until("the colour is saved", async () => (await settings()).customThemes[0]?.colors.background === "#102030");
  const { theme, customThemes } = await settings();
  expect(customThemes).toHaveLength(1);
  expect(customThemes[0]).toMatchObject({ id: theme, name: "Graphite (custom)", basedOn: "graphite" });
  expect(await variable("--color-background")).toBe("#102030");
  await field("Accent").fill("#ff8800");
  await field("Green").fill("#00ff00");
  await until("the others too", async () => (await settings()).customThemes[0].colors.ansi[2] === "#00ff00");
  expect((await settings()).customThemes).toHaveLength(1);
  expect(await variable("--color-accent")).toBe("#ff8800");
  await stage.shot("appearance");
});

it("changes fonts and sizes of the interface and of the terminal", async () => {
  const text = page.locator(".command-field__text");
  const sizeOf = () => text.evaluate((element) => getComputedStyle(element).fontSize);
  expect(await sizeOf()).toBe("13px");
  await field("Terminal: size").fill("20");
  await until("the terminal is larger", async () => (await sizeOf()) === "20px");
  await field("Editor and code: size").fill("20");
  await until("the code is larger", async () => (await variable("--mono-size")) === "20px");
  // Code in files and in changes goes with the editor, not with the interface.
  const codeSize = (name: string) =>
    page.evaluate((className) => {
      const element = document.createElement("div");
      element.className = className;
      document.body.append(element);
      const { fontSize } = getComputedStyle(element);
      element.remove();
      return Number.parseFloat(fontSize);
    }, name);
  expect(await Promise.all(["file-view__text", "patch__hunk", "code__text"].map(codeSize))).toEqual([20, 20, 18.4]);
  await field("Editor and code: font").fill("Consolas");
  await until("another font", async () => (await variable("--font-mono")).startsWith('"Consolas", "Cascadia Mono"'));
  await field("Interface: size").fill("1");
  expect((await settings()).uiFontSize).toBe(13);
  await field("Interface: size").fill("16");
  await until("the interface is larger", async () => (await variable("--mono-size")) === "20px");
  expect(await codeSize("file-view__text")).toBe(20);
  await field("Terminal line height").fill("1.5");
  await until("the numbers are saved", async () => (await settings()).lineHeight === 1.5);
  expect(await settings()).toMatchObject({ uiFontSize: 16, monoFont: "Consolas", monoFontSize: 20 });
  await stage.shot("appearance-fonts");
  for (const name of ["Interface", "Editor and code", "Terminal", "Terminal line height"]) {
    await button(`Reset: ${name}`).click();
  }
  await until("the usual size", async () => (await sizeOf()) === "13px");
  const { uiFontSize, monoFont, monoFontSize, lineHeight } = DEFAULT_SETTINGS;
  await until("all of them", async () => (await settings()).lineHeight === lineHeight);
  expect(await settings()).toMatchObject({ uiFontSize, monoFont, monoFontSize });
  expect(await field("Editor and code: font").inputValue()).toBe("");
  expect(await field("Editor and code: size").inputValue()).toBe("13");
});

it("saves the theme to a file and takes one from it", async () => {
  await stage.app.evaluate(({ session }, path) => {
    session.defaultSession.once("will-download", (_event, item) => item.setSavePath(path));
  }, file);
  await button("Save to file…").click();
  const saved = await until("the file", async () => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  });
  expect(saved).toMatchObject({ name: "Graphite (custom)", colors: { background: "#102030" } });
  writeFileSync(
    otherFile,
    JSON.stringify({ ...saved, name: "Из файла", colors: { ...saved.colors, text: "#abcdef" } }),
  );
  await field("Theme file").setInputFiles(otherFile);
  await until("the theme of the file", async () => (await variable("--color-text")) === "#abcdef");
  expect((await settings()).customThemes.map(({ name }) => name)).toEqual(["Graphite (custom)", "Из файла"]);
  writeFileSync(otherFile, JSON.stringify({ name: "Ошибка", colors: {} }));
  await field("Theme file").setInputFiles(otherFile);
  const message = page.getByRole("dialog").locator(".toast", { hasText: "no color like" });
  await message.waitFor();
  await message.getByRole("button").click();
  expect((await settings()).customThemes).toHaveLength(2);
});

it("gives the original colours back and keeps the theme after a restart", async () => {
  await field("Name").fill("Вечер");
  await button("Restore the original colors").click();
  await until("the original colour", async () => (await variable("--color-background")) === "#16181d");
  await field("Background").fill("#ffffff");
  await until("a light theme", async () => (await settings()).customThemes[1].dark === false);
  await stage.app.close();
  await stage.start();
  expect(await variable("--color-background")).toBe("#ffffff");
  expect((await settings()).customThemes[1]).toMatchObject({ name: "Вечер", basedOn: "graphite" });
});

it("removes an own theme", async () => {
  await openDialog();
  await button("Delete theme").click();
  await button("Delete").click();
  await until("the built-in theme", async () => (await settings()).theme === "graphite");
  expect((await settings()).customThemes).toHaveLength(1);
  expect(await stage.page.getByLabel("Name", { exact: true }).count()).toBe(0);
});

it("shows no problems", () => {
  expect(stage.problems).toEqual([]);
});
