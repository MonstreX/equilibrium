import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { accountOfTab } from "../../src/shared/accounts";
import { startStage, until } from "./harness";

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
const dialog = () => page.getByRole("dialog", { name: "Past conversations" });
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
  await button("New tab").click();
  await button("Past conversations…").click();
  await row().waitFor();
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
  const actions = await openActions();
  await stage.shot("past-actions");
  await actions.locator(".account-choice", { hasText: "acc2" }).click();
  await until("the other account", async () => (await accountName()) === "acc2");
  assert.equal((await active()).id, before.id);
  await until("the agent rests", async () => (await stage.tabState(await active())) === "idle");
  await say("under the other");
  expect(await log()).toContain("profile .claude-acc2 got: under the other");
  // The menu marks the account it has now.
  const marked = (await openActions()).locator("[aria-current=true]");
  await marked.waitFor();
  expect(await marked.innerText()).toContain("acc2");
  await button("Close").click();
  await dialog().waitFor({ state: "detached" });

  await stage.call("closeTab", before.id);
  await (await openActions()).locator(".account-choice", { hasText: "Main" }).click();
  await until("a tab of its own", async () => (await log()).includes("got: under the other"));
  assert.equal(await accountName(), "Main");
  assert.equal((await active()).sessionId, before.sessionId);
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
