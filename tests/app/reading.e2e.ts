import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { startStage, until } from "./harness";

const stage = await startStage("reading");
const { page, project, folder } = stage;
const button = (name: string) => page.getByRole("button", { name, exact: true });
const titles = async () => (await stage.call("getState")).tabs.map(({ title }) => title);

mkdirSync(join(folder, "docs"));
writeFileSync(
  join(folder, "docs", "guide.md"),
  [
    ...["---", "title: Guide", "---", "# Главная", "", "Some **bold** text and `code`.", ""],
    ...["| a | b |", "| - | - |", "| 1 | 2 |", "", "- [x] done", "", "See [the code](../main.ts:2), [part](#part)."],
  ].join("\n"),
);
writeFileSync(join(folder, "main.ts"), "const a = 1;\nconst b = 2;\n");

it("shows a Markdown file formatted and as its source", async () => {
  await stage.call("openFile", project.id, "docs/guide.md");
  await page.getByRole("heading", { name: "Главная" }).waitFor();
  expect(await page.locator(".file-view__document table td").allInnerTexts()).toEqual(["1", "2"]);
  await stage.shot("document");
  await button("Source").click();
  await page.getByText("# Главная").waitFor();
  expect(await page.locator(".file-view__document").count()).toBe(0);
  await stage.shot("document-source");
  await button("Preview").click();
  await page.locator(".file-view__document strong").waitFor();
});

it("opens the files a document links to, at the line", async () => {
  await page.getByRole("link", { name: "part" }).click();
  await page.getByRole("link", { name: "the code" }).click();
  await until("the file", async () => (await titles()).includes("main.ts"));
  await until("the line", async () => (await page.locator(".file-view__line--wanted").innerText()).includes("b = 2"));
  expect(await button("Source").count()).toBe(0);
});

it("closes a tab once, however often it is asked to", async () => {
  const { tabs } = await stage.call("getState");
  const file = tabs.find(({ title }) => title === "main.ts");
  if (!file) throw new Error("No tab with the file");
  await Promise.all([stage.call("closeTab", file.id), stage.call("closeTab", file.id)]);
  expect(await titles()).not.toContain("main.ts");
  expect(await page.locator(".toast").count()).toBe(0);
});

it("shows the accounts without a scroll bar at the bottom, also in a narrow window", async () => {
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(660, 700));
  await stage.call("addAccount", { provider: "claude", env: host.env, name: "second" });
  await button("Settings").click();
  await page.getByRole("button", { name: "Agents and accounts", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator(".agents__account").first().click();
  await dialog.locator(".agents__sign").waitFor();
  await stage.shot("accounts-narrow");
  const wider = await dialog.evaluate((element) =>
    [element, ...element.querySelectorAll("*")]
      .filter((one) => !["INPUT", "SELECT"].includes(one.tagName) && one.scrollWidth > one.clientWidth + 1)
      .filter((one) => one.clientWidth > 0 && getComputedStyle(one).display !== "inline")
      .map((one) => one.className),
  );
  expect(wider).toEqual([]);
});

it("reports no errors in the page", () => {
  expect(stage.problems).toEqual([]);
});
