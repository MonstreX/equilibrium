import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { by, DISTRO, isLinux, SHELL, startStage, until } from "./harness";

const stage = await startStage("window");
const { project, linuxProject, folder } = stage;
const fontSize = () =>
  stage.page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).fontSize));

it("shows a card for every project", async () => {
  assert.equal(project.name, "мой проект");
  expect(project.icon).toMatch(/^data:image\/png/);
  const again = await stage.call("addProject", { env: host.env, path: by(`${folder.toUpperCase()}\\`, `${folder}/`) });
  assert.equal(again.id, project.id);
  await stage.page.locator(`.project__select[title="${by(`${DISTRO}: `, "")}${linuxProject.path}"]`).waitFor();
  assert.equal(await stage.page.locator(".project").count(), 2);
});

it.runIf(!isLinux)("offers the shells and opens the chosen one", async () => {
  const { page } = stage;
  const distros = (await stage.call("listShells")).filter(({ env }) => env !== "win");
  await page.getByRole("button", { name: "New tab" }).click();
  // Nothing was opened here yet.
  assert.equal(await page.getByRole("group", { name: "Recent" }).count(), 0);
  await page.locator(".menu:popover-open").getByRole("button", { name: "Terminal", exact: true }).hover();
  const item = (name: string) => page.locator(".menu--side .menu__item").getByText(name, { exact: true });
  for (const name of ["PowerShell", "Git Bash"]) await item(name).waitFor();
  await page.getByRole("group", { name: "WSL" }).waitFor();
  for (const { name } of distros) await item(name).waitFor();
  await stage.shot("menu");
  await item("cmd").click();
  await page.locator(".tab-bar").getByText("cmd").waitFor();
  await page.locator(".terminal-view:not([hidden])").waitFor();
  // The next time it is one click away.
  await page.getByRole("button", { name: "New tab" }).click();
  await page.getByRole("group", { name: "Recent" }).getByRole("button", { name: "cmd", exact: true }).click();
  await page.locator(".tab-bar").getByText("cmd 2").waitFor();
});

it.runIf(!isLinux)("does not offer cmd in a project of WSL, neither for a tab nor for a command", async () => {
  const { page } = stage;
  await stage.call("setActiveProject", stage.linuxProject.id);
  await page.getByRole("button", { name: "New tab" }).click();
  const item = (name: string) => page.locator(".menu--side .menu__item").getByText(name, { exact: true });
  const terminal = page.locator('.menu__action[aria-haspopup="true"]', { hasText: "Terminal" });
  // A click opens the usual shell of the project, which is named at its side.
  await terminal.locator(".menu__note", { hasText: DISTRO }).waitFor();
  // With the arrow keys as well.
  await terminal.focus();
  await page.keyboard.press("ArrowRight");
  await page.locator(".menu--side button:focus").waitFor();
  for (const name of ["PowerShell", "Git Bash"]) await item(name).waitFor();
  await page.keyboard.press("ArrowLeft");
  await item("PowerShell").waitFor({ state: "detached" });
  await page.keyboard.press("ArrowRight");
  await item("PowerShell").waitFor();
  assert.equal(await item("cmd").count(), 0);
  // One closes the menu at the side and goes back to its item, the other closes the menu itself.
  await page.keyboard.press("Escape");
  await page.locator('.menu__action[aria-haspopup="true"]:focus', { hasText: "Terminal" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".project", { hasText: "/tmp/" }).click({ button: "right" });
  await page.getByRole("button", { name: "Project commands…" }).click();
  const choice = page.getByRole("combobox", { name: "Shell" });
  await until("the shells", async () => (await choice.locator("option").count()) > 1);
  const names = await choice.locator("option").allInnerTexts();
  assert(names.includes("PowerShell") && !names.includes("cmd"), names.join());
  await page.keyboard.press("Escape");
  await stage.call("setActiveProject", stage.project.id);
});

it.runIf(!isLinux)("hides a WSL system from the menu", async () => {
  const { page } = stage;
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Terminal", exact: true }).click();
  await page.getByRole("checkbox", { name: DISTRO }).uncheck();
  await stage.shot("settings");
  await page.keyboard.press("Escape");
  await until("the setting is saved", async () =>
    (await stage.call("getState")).settings.hiddenDistros.includes(DISTRO),
  );
  const shells = await stage.call("listShells");
  assert(shells.every((shell) => shell.name !== DISTRO));
  await stage.call("updateSettings", { hiddenDistros: [] });
});

it("changes the size of the interface with keys and wheel", async () => {
  const { page } = stage;
  const before = await fontSize();
  await page.locator(".tab-bar").hover();
  await page.keyboard.press("Control+Equal");
  await page.keyboard.press("Control+NumpadAdd");
  await until("larger", async () => (await fontSize()) === before + 2);
  await stage.shot("larger");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 100);
  await page.keyboard.up("Control");
  await until("smaller", async () => (await fontSize()) === before + 1);
});

it("applies a light theme at once", async () => {
  await stage.page.getByRole("button", { name: "Settings" }).click();
  await stage.page.getByRole("button", { name: "Appearance", exact: true }).click();
  await stage.page.getByRole("combobox", { name: "Theme" }).selectOption("paper");
  await until("light", () =>
    stage.page.evaluate(() => getComputedStyle(document.body).backgroundColor === "rgb(255, 255, 255)"),
  );
  await stage.page.keyboard.press("Escape");
  await stage.shot("light");
});

it("refuses calls the contract does not allow", async () => {
  const attempt = (method: string, ...args: unknown[]) =>
    (stage.call as (...call: unknown[]) => Promise<unknown>)(method, ...args);
  await expect(attempt("constructor")).rejects.toThrow(/Unknown call/);
  await expect(attempt("stopAll")).rejects.toThrow(/Unknown call/);
  await expect(attempt("termWrite", 5, "x")).rejects.toThrow(/Wrong data/);
  await expect(attempt("openLink", "file:///C:/Windows/notepad.exe")).rejects.toThrow(/Link not opened/);
  assert.equal(await stage.page.evaluate(() => "require" in window || "process" in window), false);
});

it("keeps running terminals when the window reloads", async () => {
  const { page } = stage;
  const tab = await stage.openShell(project, SHELL);
  await stage.type(by("$kept = 'value'; 'printed ' + 'once'", "kept=value; echo 'printed ''once'"));
  await until("the line is printed", async () => (await stage.output(tab)).includes("printed once"));
  // It is printed a moment before the command ends.
  await until("the end of the command", async () => (await stage.tabState(tab)) === "idle");
  const states = await stage.call("getTabStates");
  await page.reload();
  await page.waitForSelector(".terminal-view:not([hidden]) textarea");
  await stage.record();
  assert.deepEqual(await stage.call("getTabStates"), states);
  // The search sees the text on the screen of the reloaded window, before anything new is printed.
  await stage.showTab(tab);
  await page.keyboard.press("Control+Shift+KeyF");
  await page.keyboard.type("printed once");
  await page.getByText("1 of 1", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await stage.showTab(tab);
  await stage.type(by('"$kept-after"', 'echo "$kept-after"'));
  await until("the same shell answers", async () => (await stage.output(tab)).includes("value-after"));
  await stage.shot("reload");
});

it("restores projects, tabs and settings after a restart", async () => {
  const resizer = await stage.page.locator(".sidebar .resizer").boundingBox();
  // The toolbar stands before the panel.
  const panel = await stage.page.locator(".sidebar").boundingBox();
  assert(resizer && panel);
  await stage.page.mouse.move(resizer.x + 3, 300);
  await stage.page.mouse.down();
  await stage.page.mouse.move(panel.x + 350, 300);
  await stage.page.mouse.up();
  await until("the width is saved", async () => (await stage.call("getState")).settings.leftWidth === 350);
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 700));
  const before = await stage.call("getState");
  assert.equal(before.settings.uiFontSize, 14);
  await stage.app.close();
  await stage.start();
  const window = { width: 1000, height: 700, maximized: false };
  assert.deepEqual(await stage.call("getState"), { ...before, window });
  const size = await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  assert.deepEqual(size, [1000, 700]);
  assert.equal((await stage.page.locator(".sidebar").boundingBox())?.width, 350);
  await stage.page.waitForSelector(".terminal-view:not([hidden])");
  assert.equal(await stage.page.locator(".terminal-view").count(), 1, "only the visible terminal starts");
});

// In Linux the folder is chosen in the dialog of the system.
it.runIf(!isLinux)("shows an error above an open dialog", async () => {
  const { page } = stage;
  await page.getByRole("button", { name: "Add project" }).click();
  await page.locator(".menu").getByRole("button", { name: DISTRO, exact: true }).click();
  const add = page.getByRole("button", { name: "Add this folder" });
  await page.locator('.folder-list[aria-busy="false"]').waitFor();
  await page.getByRole("textbox", { name: "Path" }).fill("/usr");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  // The home folder of the test has a `bin` as well.
  await page.getByRole("button", { name: "lib", exact: true }).waitFor();
  // The button must mean the clicked folder at once, not when its content has arrived.
  const bin = await page.getByRole("button", { name: "bin", exact: true }).elementHandle();
  const chosen = await bin?.evaluate((element) => {
    (element as HTMLElement).click();
    return new Promise((done) =>
      requestAnimationFrame(() => done(document.querySelector<HTMLInputElement>("dialog input")?.value)),
    );
  });
  assert.equal(chosen, "/usr/bin");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add project" }).click();
  await page.locator(".menu").getByRole("button", { name: DISTRO, exact: true }).click();
  // Without a word of warning the button would add the folder listed before.
  await page.getByRole("textbox", { name: "Path" }).fill("/nowhere");
  assert(await add.isEnabled());
  // The home folder that arrives now must not replace the typed path.
  await page.locator('.folder-list[aria-busy="false"]').waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Path" }).inputValue(), "/nowhere");
  await page.getByRole("button", { name: "Go", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Could not open the folder /nowhere").waitFor();
  await dialog.getByRole("button", { name: "Close message" }).click();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  // The other way round: the home folder is there first, and the first key replaces it.
  await page.getByRole("button", { name: "Add project" }).click();
  await page.locator(".menu").getByRole("button", { name: DISTRO, exact: true }).click();
  await page.getByRole("textbox", { name: "Path" }).focus();
  await page.locator('.folder-list[aria-busy="false"]').waitFor();
  await page.keyboard.type("/usr");
  assert.equal(await page.getByRole("textbox", { name: "Path" }).inputValue(), "/usr");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

it("keeps every message until it is closed", async () => {
  const { page } = stage;
  await stage.app.evaluate(({ BrowserWindow }) => {
    const [{ webContents }] = BrowserWindow.getAllWindows();
    for (const message of ["first", "second", "first"]) webContents.send("ade:event", "problem", { message });
  });
  const toasts = page.locator(".toast__text");
  await until("two messages", async () => (await toasts.count()) === 2);
  assert.deepEqual(await toasts.allInnerTexts(), ["first", "second"]);
  await stage.shot("messages");
  await page.getByRole("button", { name: "Close message" }).first().click();
  assert.deepEqual(await toasts.allInnerTexts(), ["second"]);
  await page.getByRole("button", { name: "Close message" }).click();
  assert.equal(await toasts.count(), 0);
});

it("removes a project from the list and keeps its files", async () => {
  const { page } = stage;
  await page.getByRole("button", { name: `Actions for the project ${project.name}` }).click();
  await page.getByText("Remove from the list…").click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await until("removed", async () => (await stage.call("getState")).projects.length === 1);
  const { tabs, activeProjectId } = await stage.call("getState");
  assert.deepEqual(tabs, []);
  assert.equal(activeProjectId, linuxProject.id);
  assert(existsSync(join(folder, "favicon.png")));
});

it("comes back when it is started a second time, also with a window that is hidden", async () => {
  const isVisible = () => stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
  assert.equal(await isVisible(), false);
  await stage.app.evaluate(({ app }) => void app.emit("second-instance"));
  assert.equal(await isVisible(), true);
});

it("reports no errors in the page", () => {
  assert.deepEqual(stage.problems, []);
});
