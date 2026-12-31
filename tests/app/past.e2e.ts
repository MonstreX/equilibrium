import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { accountOfTab } from "../../src/shared/accounts";
import { SHELL, startStage, until } from "./harness";

const stage = await startStage("past", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { page, project } = stage;
const handoff = join(stage.folder, "HANDOFF.md");

const field = () => page.getByRole("textbox", { name: "Message", exact: true });
const log = () => page.getByRole("log").innerText();
const button = (name: string) => page.getByRole("button", { name, exact: true });
const dialog = () => page.getByRole("dialog", { name: "Session" });
const row = () => dialog().locator(".conversation", { hasText: "hello there" });
const active = async () => {
  const { tabs, activeTabs } = await stage.call("getState");
  const tab = tabs.find(({ id }) => id === activeTabs[project.id]);
  assert(tab?.kind === "chat");
  return tab;
};
const accountName = async () => accountOfTab(await stage.call("getState"), await active())?.name;
async function say(text: string): Promise<void> {
  await field().fill(text);
  await page.keyboard.press("Enter");
  await until("the answer", async () => (await log()).includes(`got: ${text}`));
  await until("the agent rests", async () => (await stage.tabState(await active())) === "idle");
}
async function openList(): Promise<void> {
  await stage.sessions("Resume");
  await row().waitFor();
}
const under = () => dialog().getByLabel("Agent and account", { exact: true });
const chosenAccount = () => under().locator("option:checked").innerText();
async function chooseAccount(name: string): Promise<void> {
  const value = await under().locator("option", { hasText: name }).first().getAttribute("value");
  await under().selectOption(value);
}
async function openActions() {
  await openList();
  await button("Actions for the conversation “hello there”").click();
  return page.locator(".conversation .menu:popover-open").first();
}

it("looks into a conversation that is open in a tab, and a rest of the pointer opens nothing", async () => {
  await stage.call("openChat", project.id, {});
  await say("hello there");
  await say("and the second");
  await openList();
  await row().hover();
  await page.waitForTimeout(700);
  assert.equal(await page.locator(".preview:popover-open").count(), 0);
  await button("Look into the conversation “hello there”").click();
  const viewer = page.getByRole("dialog", { name: "hello there" });
  await viewer.getByText("and the second", { exact: true }).waitFor();
  assert.equal(await viewer.locator(".question").count(), 2);
  // In a narrow window it keeps inside.
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 560));
  await until("the narrow window", async () => (await page.evaluate(() => innerWidth)) < 900);
  const box = await viewer.boundingBox();
  assert(box);
  const [width, height] = await page.evaluate(() => [innerWidth, innerHeight]);
  expect(Math.min(box.x, box.y)).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(box.y + box.height).toBeLessThanOrEqual(height);
  await stage.shot("viewer-narrow");
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1360, 860));
  await until("the wide window", async () => (await page.evaluate(() => innerWidth)) > 1300);
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });
  await dialog().waitFor();
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "detached" });
});

it("goes on with it under another account, also when it is open in a tab", async () => {
  const before = await active();
  assert.equal(await accountName(), "Main");
  await openActions();
  await stage.shot("past-actions");
  await page.keyboard.press("Escape");
  await button("Look into the conversation “hello there”").click();
  await page.getByRole("dialog", { name: "hello there" }).getByRole("button", { name: "Show the tab" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "hello there" }).waitFor({ state: "detached" });
  // As long as nothing else is chosen, the tab is only shown.
  await button("Show the tab").waitFor();
  await chooseAccount("acc2");
  await stage.shot("session-continue");
  await button("Go on").click();
  await until("the other account", async () => (await accountName()) === "acc2");
  assert.equal((await active()).id, before.id);
  await until("the agent rests", async () => (await stage.tabState(await active())) === "idle");
  await say("under the other");
  expect(await log()).toContain("profile .claude-acc2 got: under the other");
  // The window names the account it has now.
  await openList();
  expect(await chosenAccount()).toBe("Claude, acc2");
  await button("Close").click();
  await dialog().waitFor({ state: "detached" });

  await stage.call("closeTab", before.id);
  await openList();
  // And the last one, when the tab is closed.
  expect(await chosenAccount()).toBe("Claude, acc2");
  await chooseAccount("Main");
  await button("Go on").click();
  await until("a tab of its own", async () => (await log()).includes("got: under the other"));
  assert.equal(await accountName(), "Main");
  assert.equal((await active()).sessionId, before.sessionId);
});

it("goes on directly in a terminal, and remembers it", async () => {
  const before = await active();
  await stage.call("closeTab", before.id);
  await openList();
  await dialog().getByRole("radio", { name: "Terminal" }).check();
  await row().getByRole("button").first().press("Enter");
  const tab = await until("the terminal", async () => {
    const { tabs } = await stage.call("getState");
    return tabs.find((one) => one.kind === "terminal" && one.agent?.sessionId === before.sessionId);
  });
  assert.equal(tab.title, "hello there");
  await until("the saved messages", async () => /messages=[1-9]/.test(await stage.output(tab)), 15_000);
  await openList();
  // An open one stays what it is.
  assert(await dialog().getByRole("radio", { name: "Chat" }).isDisabled());
  await button("Close").click();
  await stage.call("closeTab", tab.id);
  await openList();
  assert(await dialog().getByRole("radio", { name: "Terminal" }).isChecked());
  await dialog().getByRole("radio", { name: "Chat" }).check();
  await row().getByRole("button").first().dblclick();
  await until("the chat again", async () => (await log()).includes("got: under the other"));
  assert.equal((await active()).sessionId, before.sessionId);
});

it("goes on by the buttons of its row, in the view the user presses", async () => {
  const before = await active();
  const inRow = (text: string) => row().getByRole("button", { name: `${text}: “hello there”`, exact: true });
  await stage.call("closeTab", before.id);
  await openList();
  await page.getByRole("searchbox").hover();
  await row().hover();
  await inRow("Terminal").click();
  const tab = await until("the terminal", async () => {
    const { tabs } = await stage.call("getState");
    return tabs.find((one) => one.kind === "terminal" && one.agent?.sessionId === before.sessionId);
  });
  await dialog().waitFor({ state: "detached" });
  await until("the saved messages", async () => /messages=[1-9]/.test(await stage.output(tab)), 15_000);
  // From another tab the row leads back to it.
  const shell = await stage.openShell(project, SHELL);
  await stage.showTab(shell);
  await openList();
  expect(await row().locator(".conversation__way").count()).toBe(1);
  await inRow("Show the tab").click();
  await until("its tab", async () => (await stage.call("getState")).activeTabs[project.id] === tab.id);
  await stage.call("closeTab", shell.id);
  await stage.call("closeTab", tab.id);
  await openList();
  await row().hover();
  await inRow("Chat").click();
  await until("the chat again", async () => (await log()).includes("got: under the other"));
  assert.equal((await active()).sessionId, before.sessionId);
});

it("lets an account chosen below the list count for the chosen conversation only", async () => {
  const other = await active();
  await stage.call("closeTab", other.id);
  await stage.call("openChat", project.id, {});
  await say("another talk");
  await stage.call("closeTab", (await active()).id);
  await openList();
  const hintOf = (text: string) =>
    dialog().locator(".conversation", { hasText: text }).locator(".conversation__way").first().getAttribute("title");
  const usual = await hintOf("hello there");
  await row().getByRole("button").first().click();
  const chosen = (await chosenAccount()).endsWith("acc2") ? "Main" : "acc2";
  await chooseAccount(chosen);
  expect(await hintOf("hello there")).toBe(`Go on in a chat · Claude, ${chosen}`);
  // The choice cannot be seen any more, so the buttons of the row go back to what is usual.
  await dialog().locator(".conversation", { hasText: "another talk" }).getByRole("button").first().click();
  expect(await hintOf("hello there")).toBe(usual);
  await row().hover();
  await row().getByRole("button", { name: "Chat: “hello there”", exact: true }).click();
  await until("the first talk", async () => (await log()).includes("got: under the other"));
});

it("leads back from handing over to the list as it was", async () => {
  await (await openActions()).getByRole("button", { name: "Hand over to another agent…" }).click();
  const handing = page.getByRole("dialog", { name: "Hand the work over" });
  await handing.getByRole("button", { name: "Back" }).click();
  await row().waitFor();
  await until("the focus", () => page.evaluate(() => document.activeElement?.getAttribute("type") === "search"));
  assert.equal(await page.locator("dialog[open]").count(), 1);
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "detached" });
});

it("hands it over to another account in a file", async () => {
  const before = await active();
  assert(!existsSync(handoff));
  await (await openActions()).getByRole("button", { name: "Hand over to another agent…" }).click();
  const handing = page.getByRole("dialog", { name: "Hand the work over" });
  await handing.getByLabel("Account that gets the work").selectOption({ label: "acc2" });
  await stage.shot("handoff-dialog");
  await handing.getByRole("button", { name: "Hand over", exact: true }).click();
  await until("the new chat", async () => (await active()).id !== before.id);
  await until("its text", async () => (await field().inputValue()).startsWith("Read HANDOFF.md in the project folder"));
  assert.equal(await accountName(), "acc2");
  // It is a new conversation, and nothing has been sent in it.
  assert.notEqual((await active()).sessionId, before.sessionId);
  const text = readFileSync(handoff, "utf8");
  expect(text).toMatch(/^# Handoff: hello there\n/);
  expect(text).toContain("### User\n\nhello there\n\n### Agent\n\n");
  expect(text).toContain("and the second");
  await stage.shot("handoff");
  await page.keyboard.press("Enter");
  await until("the answer", async () => (await log()).includes("got: Read HANDOFF.md"));
});

it("lets the agent write the file, and the conversation stays as it is", async () => {
  const [saved] = readdirSync(join(stage.home, ".claude", "projects"), { recursive: true })
    .map((name) => join(stage.home, ".claude", "projects", String(name)))
    .filter((file) => file.endsWith(".jsonl") && readFileSync(file, "utf8").includes("and the second"));
  const before = readFileSync(saved, "utf8");
  await (await openActions()).getByRole("button", { name: "Hand over to another agent…" }).click();
  const handing = page.getByRole("dialog", { name: "Hand the work over" });
  await handing.getByLabel(/^Claude: a thought-out summary/).check();
  await handing.getByLabel("Account that writes").selectOption({ label: "acc2" });
  await handing.getByLabel("What matters next").fill("finish the tests");
  await stage.shot("handoff-agent");
  await handing.getByRole("button", { name: "Hand over", exact: true }).click();
  await handing.waitFor({ state: "detached" });
  await until("its text", async () => (await field().inputValue()).startsWith("Read HANDOFF-2.md"));
  const text = readFileSync(join(stage.folder, "HANDOFF-2.md"), "utf8");
  expect(text).toContain("## What matters next\n\nfinish the tests\n\naside **The user hands this work over");
  assert.equal(readFileSync(saved, "utf8"), before);
});

it("gives up the agent that writes, and nothing is left", async () => {
  const { tabs } = await stage.call("getState");
  await (await openActions()).getByRole("button", { name: "Hand over to another agent…" }).click();
  const handing = page.getByRole("dialog", { name: "Hand the work over" });
  await handing.getByLabel(/^Claude: a thought-out summary/).check();
  await handing.getByLabel("What matters next").fill("take your time");
  await handing.getByRole("button", { name: "Hand over", exact: true }).click();
  await handing.getByText("Claude is writing.").waitFor();
  await stage.shot("handoff-writing");
  await handing.getByRole("button", { name: "Cancel" }).click();
  await handing.waitFor({ state: "detached" });
  await page.waitForTimeout(1000);
  assert(!existsSync(join(stage.folder, "HANDOFF-3.md")));
  assert.equal((await stage.call("getState")).tabs.length, tabs.length);
  // The user has given up themselves, that is no error.
  assert.equal(await page.locator(".toast").count(), 0);
  assert.deepEqual(stage.problems, []);
});
