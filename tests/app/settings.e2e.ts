import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "playwright-core";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import type { Settings } from "../../src/shared/types";
import { CMD, isLinux, SHELL, startStage, until } from "./harness";

const stage = await startStage("settings", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project, folder } = stage;

const dialog = () => stage.page.getByRole("dialog", { name: "Settings" });
const button = (name: string) => stage.page.getByRole("button", { name, exact: true });
const page = (name: string) => dialog().getByRole("button", { name, exact: true }).click();
const press = (keys: string) => stage.page.keyboard.press(keys);
const settings = async () => (await stage.call("getState")).settings;
const change = (patch: Partial<Settings>) => stage.call("updateSettings", patch);
const saved = (name: keyof Settings, value: unknown) =>
  until(`${name} is ${value}`, async () => {
    const now = (await settings())[name];
    return (Array.isArray(now) ? now.join() : now) === value;
  });
const agents = () => dialog().getByRole("region", { name: "Agents and accounts" });
const accountRow = (name: string) => agents().locator(".agents__account", { hasText: name });
/** Shows an agent beside the list. */
async function showAgent(name: string): Promise<Locator> {
  await agents().locator(".agents__entry", { hasText: name }).first().click();
  const details = agents().getByRole("region", { name, exact: true });
  await details.waitFor();
  return details;
}
const height = (element: Locator) => element.evaluate((one) => one.getBoundingClientRect().height);

it("opens with Ctrl+comma, is used with the keyboard and gives the focus back", async () => {
  const shell = await stage.openShell(project, SHELL);
  await stage.showTab(shell);
  await press("Control+Comma");
  await dialog().waitFor();
  await stage.shot("settings-general");
  // The search has the focus.
  await stage.page.keyboard.type("thinking at once");
  await until("one setting", async () => (await dialog().locator(".setting").count()) === 1);
  // Over the pages, however many there are, to the only setting.
  const setting = dialog().getByRole("checkbox");
  const isReached = () => setting.evaluate((element) => element === document.activeElement);
  for (let step = 0; step < 15 && !(await isReached()); step++) await press("Tab");
  expect(await isReached()).toBe(true);
  await press("Space");
  await saved("showThoughts", true);
  await stage.shot("settings-search");
  // The accounts are not asked for their logins with every letter: the search only leads to their page.
  await dialog().getByRole("searchbox").fill("accounts");
  await dialog().getByRole("button", { name: "Open “Agents and accounts”" }).waitFor();
  expect(await dialog().getByRole("button", { name: "Log in" }).count()).toBe(0);
  await dialog().getByRole("button", { name: "Open “Agents and accounts”" }).click();
  await accountRow("Main").waitFor();
  await dialog().getByRole("searchbox").fill("nothing like this");
  await dialog().getByText("No settings found").waitFor();
  await press("Escape");
  await press("Escape");
  await dialog().waitFor({ state: "detached" });
  await until("the focus in the terminal", () =>
    stage.page.evaluate(() => document.activeElement?.closest(".terminal-view") !== null),
  );
});

it("shows every page", async () => {
  await button("Settings").click();
  for (const name of [
    "Appearance",
    "Chat",
    "Terminal",
    "Agents and accounts",
    "Browser",
    "Files and git",
    "Keyboard shortcuts",
  ]) {
    await page(name);
    await dialog().getByRole("region", { name }).waitFor();
    await stage.shot(`settings-${name.toLowerCase().replaceAll(" ", "-")}`);
  }
  await page("Notifications");
  await stage.shot("settings-notifications");
});

it("marks what has been changed, keeps it over a restart and resets it", async () => {
  await page("Chat");
  const reset = () => button("Reset: Send messages with");
  expect(await reset().count()).toBe(0);
  await dialog().getByLabel("Send messages with").selectOption("Ctrl+Enter");
  await saved("sendWith", "ctrlEnter");
  await reset().waitFor();
  // The state is written a moment after its change.
  await stage.page.waitForTimeout(800);
  await stage.app.close();
  await stage.start();
  expect(await settings()).toMatchObject({ sendWith: "ctrlEnter", showThoughts: true, foldActions: true });
  await button("Settings").click();
  await page("Chat");
  await reset().click();
  await saved("sendWith", "enter");
  expect(
    await dialog()
      .getByLabel("Send messages with")
      .evaluate((one) => one === document.activeElement),
  ).toBe(true);
  await button("Reset: Open thinking at once").click();
  await saved("showThoughts", false);
  expect(await dialog().locator(".setting--changed").count()).toBe(0);
});

it("shows the index of the messages, and deletes it to be built anew", async () => {
  const file = join(stage.dataDir, "texts.db");
  const anew = () => dialog().getByRole("button", { name: /Index of the messages|Build anew/ });
  await page("Agents and accounts");
  await stage.call("readTexts", { env: host.env }, "claude");
  expect(existsSync(file)).toBe(true);
  await page("Chat");
  await anew().click();
  await dialog().getByText("will be read with the list of conversations").waitFor();
  expect(await anew().isDisabled()).toBe(true);
  expect(existsSync(file)).toBe(false);
  await stage.call("readTexts", { env: host.env }, "claude");
  await dialog().getByRole("checkbox", { name: "Search past conversations by what was said in them" }).click();
  await saved("searchTexts", false);
  await until("no index", async () => !existsSync(file));
  await change({ searchTexts: true });
});

it("allows everything to new chats only after a question", async () => {
  await page("Agents and accounts");
  const field = (await showAgent("Claude Code")).getByLabel("Permissions");
  const everything = await field.locator("option").last().innerText();
  const question = stage.page.getByRole("dialog", { name: "Allow everything without asking?" });
  await field.selectOption(everything);
  await question.waitFor();
  await question.getByRole("button", { name: "Cancel" }).click();
  await question.waitFor({ state: "detached" });
  expect((await settings()).newChats).toEqual({});
  expect(await field.locator("option:checked").innerText()).not.toBe(everything);
  await field.selectOption(everything);
  await question.getByRole("button", { name: "Allow everything" }).click();
  const chosen = async () => (await settings()).newChats.claude;
  await until("the choice", async () => (await chosen())?.permissionMode === "bypassPermissions");
  await button("Reset: New chats").click();
  await until("no choice", async () => (await chosen()) === undefined);
  expect(await field.locator("option:checked").innerText()).not.toBe(everything);
});

it("shows where an agent is installed, and tells its account by the sign the user gives it", async () => {
  const claude = await showAgent("Claude Code");
  await claude.locator(".agents__system", { hasText: /installed · version 9\.8\.7/ }).waitFor();
  await stage.shot("settings-agent");
  await accountRow("Main").getByText("ready").waitFor();
  await accountRow("Main").click();
  const account = () => agents().getByRole("region", { name: /^(Main|Home)$/ });
  await account().getByText(".claude@test").waitFor();
  await account().getByRole("textbox", { name: "Letters of the sign" }).fill("HQ");
  await account().getByRole("radio", { name: "Color 3" }).check();
  const mine = async () => (await stage.call("getState")).accounts[0];
  await until("the sign", async () => (await mine()).letters === "HQ" && (await mine()).color !== undefined);
  const sign = accountRow("Main").locator(".account-sign");
  await until("the sign in the list", async () => (await sign.textContent()) === "HQ");
  expect(await sign.locator("circle").getAttribute("fill")).toBe((await mine()).color);
  await account().getByRole("textbox", { name: "Name" }).fill("Home");
  await press("Tab");
  await accountRow("Home").waitFor();
  await stage.shot("settings-account");
  await account().getByRole("textbox", { name: "Letters of the sign" }).fill("");
  await account().getByRole("radio", { name: "Color by itself" }).check();
  await until("the usual sign", async () => (await sign.count()) === 0 || (await mine()).letters === undefined);
  await account().getByRole("textbox", { name: "Name" }).fill("Main");
  await press("Tab");
  await accountRow("Main").waitFor();
});

it("offers no agent that is switched off, and has all of it back later", async () => {
  await page("Agents and accounts");
  await accountRow("Main").waitFor();
  const agent = (await showAgent("Claude Code")).getByRole("checkbox", { name: "Offer in menus and lists" });
  await agent.uncheck();
  await saved("agentsOff", "claude");
  await stage.shot("settings-agents-off");
  await agents().locator(".agents__entry", { hasText: "Claude Code" }).getByText("switched off").waitFor();
  expect(await agents().locator(".agents__account").count()).toBe(0);
  await press("Escape");
  // The page has asked every agent already. In a new window nothing is known of them.
  await stage.page.reload();
  await stage.record();
  await button("Settings").waitFor();
  // A field that is switched off with the focus in it swallows Esc, so it must not keep the focus for a moment.
  await stage.page.evaluate(() => {
    new MutationObserver((changes) => {
      const isKept = changes.some(({ target }) => target === document.activeElement);
      document.body.dataset.switchedOff = isKept
        ? "with the focus"
        : (document.body.dataset.switchedOff ?? "without it");
    }).observe(document, { subtree: true, attributeFilter: ["disabled"] });
  });
  const window = await stage.sessions("New");
  for (const name of ["Codex", "OpenCode"])
    await window.locator(".worker", { hasText: name }).first().locator("input:disabled").waitFor();
  expect(await stage.page.evaluate(() => document.body.dataset.switchedOff)).toBe("without it");
  expect(await window.locator(".worker", { hasText: "Claude Code" }).count()).toBe(0);
  await press("Escape");
  await window.waitFor({ state: "detached" });
  await button("Settings").click();
  await page("Agents and accounts");
  await showAgent("Claude Code");
  await agent.check();
  await saved("agentsOff", "");
  await accountRow("Main").waitFor();
});

it("takes a program for files", async () => {
  await page("Files and git");
  const program = join(stage.dataDir, "my editor.exe");
  writeFileSync(program, "");
  await dialog().getByLabel("Program file").setInputFiles(program);
  await saved("editor", program);
  await dialog().getByText("my editor.exe").waitFor();
  // A script is refused in plain words, and the choice stays. In Linux a script is a program like others.
  if (!isLinux) {
    const script = join(stage.dataDir, "editor.cmd");
    writeFileSync(script, "");
    await dialog().getByLabel("Program file").setInputFiles(script);
    const message = dialog().locator(".toast", { hasText: "Choose a program (.exe) on a drive of this computer." });
    await message.getByRole("button").click();
  }
  await dialog().getByText("my editor.exe").waitFor();
  expect((await settings()).editor).toBe(program);
  await button("Reset: Program for “Open in editor”").click();
  await saved("editor", "");
  await press("Escape");
  await dialog().waitFor({ state: "detached" });
});

it("sends with Ctrl+Enter and shows edits and thoughts at once", async () => {
  await change({ sendWith: "ctrlEnter", openEdits: true, showThoughts: true, foldActions: false });
  await stage.call("openChat", project.id, {});
  const field = stage.page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("many");
  await press("Enter");
  await stage.page.keyboard.type("lines");
  expect(await field.inputValue()).toBe("many\nlines");
  // A whole command is only chosen by Enter; over the open list Ctrl+Enter sends.
  await field.fill("");
  await stage.page.keyboard.type("/compact");
  await stage.page.locator(".composer__choices").waitFor();
  await press("Enter");
  await stage.page.waitForTimeout(300);
  expect((await field.inputValue()).trim()).toBe("/compact");
  expect(await stage.page.getByRole("log").locator(".question__text").count()).toBe(0);
  await field.fill("many");
  await press("Control+Enter");
  const log = stage.page.getByRole("log");
  await log.getByText("All is done.").waitFor();
  expect(await log.locator(".tool-group__line").count()).toBe(0);
  const cards = log.locator(".tool-card");
  await until("four actions", async () => (await cards.count()) === 4);
  const isOpen = (card: Locator) => card.evaluate((element) => (element as HTMLDetailsElement).open);
  expect(await Promise.all([0, 1, 2, 3].map((place) => isOpen(cards.nth(place))))).toEqual([false, false, true, false]);
  await cards.nth(2).locator(".diff__line--added").waitFor();
  expect(await isOpen(log.locator(".thinking"))).toBe(true);
  await stage.shot("settings-chat-open");
  await change({ thoughts: false });
  await until("no thoughts", async () => (await log.locator(".thinking").count()) === 0);
  expect(await cards.count()).toBe(4);
  expect(await log.getByText("All is done.").count()).toBe(1);
  await change({ thoughts: true });
  await until("the thoughts", async () => (await log.locator(".thinking").count()) === 1);
  // The user still opens and closes them.
  await cards.nth(2).locator("summary").click();
  expect(await isOpen(cards.nth(2))).toBe(false);
  // An edit that opens by itself does not keep the whole group open.
  await change({ foldActions: true });
  await until("one line", async () => (await log.locator(".tool-group__line").count()) === 1);
  expect(await cards.count()).toBe(0);
  await change({ sendWith: "enter", openEdits: false, showThoughts: false });
});

it("follows the answer or stays where the question is", async () => {
  const field = stage.page.getByRole("textbox", { name: "Message", exact: true });
  const log = stage.page.getByRole("log");
  const below = () => log.evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight);
  const ask = async (word: string) => {
    await field.fill(Array.from({ length: 60 }, (_, line) => `${word} ${line}`).join("\n\n"));
    await press("Enter");
    await log
      .locator(".markdown", { hasText: `${word} 59` })
      .last()
      .waitFor();
    await until("the rest", async () => {
      const tabs = await stage.call("getTabStates");
      return Object.values(tabs).every((state) => state !== "working");
    });
  };
  await ask("followed");
  await until("the end", async () => (await below()) < 5);
  await change({ followAnswer: false });
  await ask("left");
  expect(await below()).toBeGreaterThan(300);
  // A message that waits for its turn does not pull the list along with the answer.
  await field.fill("many");
  await press("Enter");
  await stage.page.getByRole("button", { name: "Stop", exact: true }).waitFor();
  await field.fill("queued words");
  await press("Enter");
  await stage.page.getByText("queued for the next step", { exact: true }).waitFor();
  const top = () => log.evaluate((list) => list.scrollTop);
  const before = await top();
  await log.locator(".tool-card").nth(3).waitFor();
  expect(await top()).toBe(before);
  await log.getByText("got: queued words").waitFor();
  await change({ followAnswer: true });
});

it("asks before a chat or a terminal is closed, but not when nothing can be lost", async () => {
  const closeOf = ({ id }: { id: string }) =>
    stage.page.locator(`.tab-bar__tab[data-sort-id="${id}"]`).getByRole("button", { name: /^Close/ });
  const question = stage.page.getByRole("dialog", { name: /^Close “/ });
  const isOpen = async (tab: { id: string }) => (await stage.call("getState")).tabs.some(({ id }) => id === tab.id);
  const empty = await stage.call("openChat", project.id, {});
  // Until it is loaded, nobody knows that it is empty.
  await stage.page.getByText("New conversation in").waitFor();
  await closeOf(empty).click();
  await until("no empty chat", async () => !(await isOpen(empty)));

  const chat = await stage.call("openChat", project.id, {});
  await stage.page.getByRole("textbox", { name: "Message", exact: true }).fill("a word");
  await press("Enter");
  await stage.page.getByRole("log").getByText("got: a word").waitFor();
  await until("the rest", async () => (await stage.tabState(chat)) === "idle");
  const terminal = await stage.openShell(project, CMD);
  for (const [tab, text] of [
    [chat, "The conversation is kept"],
    [terminal, "The terminal will be ended"],
  ] as const) {
    await closeOf(tab).click();
    await question.getByText(text).waitFor();
    await press("Escape");
    await question.waitFor({ state: "detached" });
    assert(await isOpen(tab));
    await closeOf(tab).click();
    await question.locator(".button--main").click();
    await until("no tab", async () => !(await isOpen(tab)));
  }
  const quiet = await stage.openShell(project, CMD);
  await change({ confirmClose: "busy" });
  await closeOf(quiet).click();
  await until("no terminal", async () => !(await isOpen(quiet)));
  await change({ confirmClose: "always" });
});

it("closes a tab that works without a question if the user wants none", async () => {
  const chat = await stage.call("openChat", project.id, {});
  const field = stage.page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("slow");
  await press("Enter");
  await until("the work", async () => (await stage.tabState(chat)) === "working");
  const close = stage.page.locator(`.tab-bar__tab[data-sort-id="${chat.id}"]`).getByRole("button", { name: /^Close/ });
  await close.click();
  const question = stage.page.getByRole("heading", { name: /^Close “/ });
  await question.waitFor();
  await press("Escape");
  await question.waitFor({ state: "detached" });
  await change({ confirmClose: "never" });
  await close.click();
  await until("no tab", async () => !(await stage.call("getState")).tabs.some(({ id }) => id === chat.id));
  expect(await question.count()).toBe(0);
  await change({ confirmClose: "always" });
});

it("wraps long lines, also in the editor, and opens Markdown as its source", async () => {
  const long = `const text = "${"many words ".repeat(60)}${"x".repeat(400)}";`;
  writeFileSync(join(folder, "long.ts"), `${long}\nconst short = 1;\n\n\t\t${long}\n`);
  writeFileSync(join(folder, "read.md"), "# Heading\n\ntext\n");
  await stage.call("openFile", project.id, "long.ts");
  const text = stage.page.locator(".file-view__text");
  await text.waitFor();
  const line = text.locator(".file-view__line").first();
  const [single, one] = [await height(line), await text.evaluate((list) => list.scrollWidth - list.clientWidth)];
  await change({ wrapLines: true });
  await until("several lines", async () => (await height(line)) > single * 3);
  const parent = () => text.evaluate((list) => [list.parentElement?.scrollWidth, list.parentElement?.clientWidth]);
  const [content, view] = await parent();
  expect(content).toBe(view);
  expect(one).toBeGreaterThanOrEqual(0);
  await stage.shot("settings-wrap");

  await button("Edit").click();
  const field = stage.page.locator(".editor__text");
  await field.waitFor();
  await until("the field over its look", async () => {
    const boxes = await stage.page.evaluate(() =>
      [".editor__look", ".editor__text"].map((name) => {
        const element = document.querySelector(name);
        const { height: size, width } = element?.getBoundingClientRect() ?? { height: 0, width: 0 };
        return [size, width, (element?.scrollHeight ?? 0) - (element?.clientHeight ?? 0)].map(Math.round).join();
      }),
    );
    return boxes[0] === boxes[1];
  });
  await stage.shot("settings-wrap-editor");
  await press("Escape");

  // Also far from the start: the field and what is seen show the same line.
  const lines = Array.from({ length: 600 }, (_, line) => `// ${line} ${"many words ".repeat(20)}`);
  writeFileSync(join(folder, "many.ts"), lines.join("\n"));
  writeFileSync(join(folder, "link.md"), "[the line](many.ts:400)");
  await stage.call("openFile", project.id, "link.md");
  await stage.page.getByRole("link", { name: "the line" }).click();
  // A file opened at a line shows this line, however many rows are before it.
  const wanted = stage.page.locator(".file-view__line--wanted");
  await wanted.waitFor();
  const place = () =>
    wanted.evaluate((one) => {
      const [line, view] = [one.getBoundingClientRect(), (one.closest(".file-view") ?? one).getBoundingClientRect()];
      return line.top >= view.top && line.bottom <= view.bottom;
    });
  await until("the line in sight", place);
  await button("Edit").click();
  await field.waitFor();
  const apart = () =>
    stage.page.evaluate(() => {
      const [look, field] = [".editor__look", ".editor__text"].map((name) => document.querySelector(name));
      const last = look?.lastElementChild?.getBoundingClientRect();
      const padding = Number.parseFloat(getComputedStyle(field as Element).paddingBlockEnd);
      return Math.abs((last?.bottom ?? 0) + padding - (field?.getBoundingClientRect().bottom ?? 0));
    });
  await until("the end of both at one place", async () => (await apart()) < 2);

  await change({ markdownSource: true });
  await stage.call("openFile", project.id, "read.md");
  await stage.page.locator(".file-view__text", { hasText: "# Heading" }).waitFor();
  await change({ markdownSource: false });
  await stage.page.getByRole("heading", { name: "Heading" }).waitFor();
});

it("tells the system about the agents only while the user is elsewhere", async () => {
  // Nothing appears on the screen of the person at the computer.
  await stage.app.evaluate(({ BrowserWindow, Notification }) => {
    const shown: Electron.Notification[] = [];
    Object.assign(globalThis, { shown, looks: false });
    Notification.prototype.show = function show() {
      shown.push(this);
    };
    BrowserWindow.prototype.isFocused = () => (globalThis as { looks?: boolean }).looks ?? false;
  });
  const notes = () =>
    stage.app.evaluate(() =>
      (globalThis as unknown as { shown: Electron.Notification[] }).shown.map(({ title, body }) => `${title}: ${body}`),
    );
  const chat = await stage.call("openChat", project.id, { title: "Colours" });
  const field = stage.page.getByRole("textbox", { name: "Message", exact: true });
  const say = async (text: string) => {
    await field.fill(text);
    await press("Enter");
  };
  await say("first");
  await stage.page.getByRole("log").getByText("got: first").waitFor();
  await until("the answer", async () => (await stage.tabState(chat)) === "idle");
  expect(await notes()).toEqual([]);

  await change({ notifyAttention: true, notifyDone: true });
  await say("ask");
  const name = `Colours · ${project.name}`;
  await until("the first one", async () => (await notes()).length === 1);
  expect(await notes()).toEqual([`${name}: The agent waits for your answer.`]);
  const other = (await stage.call("getState")).tabs.find(({ id }) => id !== chat.id);
  if (!other) throw new Error("No other tab");
  await stage.call("setActiveTab", other.projectId, other.id);
  await stage.app.evaluate(() =>
    (globalThis as unknown as { shown: Electron.Notification[] }).shown[0].emit("click", {} as never),
  );
  await until("the tab of the agent", async () => (await stage.call("getState")).activeTabs[project.id] === chat.id);

  await stage.page.getByRole("radio", { name: "Red" }).check();
  await button("Answer").click();
  await until("the end", async () => (await notes()).length === 2);
  expect((await notes())[1]).toBe(`${name}: The agent has finished.`);
  // The app has sounds of its own.
  const silent = await stage.app.evaluate(() =>
    (globalThis as unknown as { shown: Electron.Notification[] }).shown.map((one) => one.silent),
  );
  expect(silent).toEqual([true, true]);
  await stage.app.evaluate(() => Object.assign(globalThis, { looks: true }));
  await say("second");
  await stage.page.getByRole("log").getByText("got: second").waitFor();
  await until("the rest", async () => (await stage.tabState(chat)) === "idle");
  expect(await notes()).toHaveLength(2);
});

it("reports no errors in the page", () => {
  expect(stage.problems).toEqual([]);
});
