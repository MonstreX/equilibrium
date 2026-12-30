import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ChatTab } from "../../src/shared/types";
import { startStage, until } from "./harness";

const stage = await startStage("acp");
const { project, folder } = stage;
await stage.call("setActiveProject", project.id);
const program = `"${process.execPath}" "${join(import.meta.dirname, "fake-acp.mjs")}"`;
const kept = () => readdirSync(join(stage.home, "fake-acp"));

const button = (name: string) => stage.page.getByRole("button", { name, exact: true });
const dialog = (name: string) => stage.page.getByRole("dialog", { name });
const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const log = () => stage.page.getByRole("log").innerText();
const active = async () => {
  const { tabs, activeTabs } = await stage.call("getState");
  return tabs.find(({ id }) => id === activeTabs[project.id]) as ChatTab;
};
const rests = () => until("the agent rests", async () => (await stage.tabState(await active())) === "idle");
async function say(text: string): Promise<void> {
  await field().fill(text);
  await stage.page.keyboard.press("Enter");
}

it("takes an agent by its command and talks to it in a chat", async () => {
  await button("Settings").click();
  const settings = dialog("Settings");
  await settings.getByRole("button", { name: "Agents and accounts", exact: true }).click();
  await settings.getByRole("button", { name: "Add…" }).click();
  const add = settings.getByRole("button", { name: "Add", exact: true });
  expect(await add.isDisabled()).toBe(true);
  await settings.getByRole("textbox", { name: "Name", exact: true }).fill("Helper");
  await settings.getByRole("textbox", { name: "Command for chats" }).fill(program);
  await add.click();
  await settings.getByRole("button", { name: "Remove: Helper" }).waitFor();
  // It can be switched off as the others.
  await settings
    .getByRole("region", { name: "Helper" })
    .getByRole("checkbox", { name: "Offer in menus and lists" })
    .waitFor();
  await stage.shot("settings-own-agents");
  await stage.page.keyboard.press("Escape");

  await stage.newSession("Helper");
  await say("hello there");
  await until("the answer", async () => (await log()).includes("echo (fake/small, low, build): hello there"));
  await rests();
  const { sessionId } = await active();
  expect(kept()).toEqual([`${sessionId}.json`]);
});

it("offers what the agent tells, and nothing it cannot do", async () => {
  await stage.choose("Model", "Large");
  await stage.page.getByRole("combobox", { name: "Permissions" }).selectOption({ label: "Plan" });
  await until("the mode", async () => (await active()).permissionMode === "plan");
  await say("again");
  await until("the answer", async () => (await log()).includes("echo (fake/large, low, plan): again"));
  await rests();
  await stage.shot("acp-chat");
  await stage.page.getByRole("combobox", { name: "Permissions" }).selectOption({ label: "Build" });
  await until("the mode", async () => (await active()).permissionMode === "build");
  await say("and back");
  await until("the answer", async () => (await log()).includes("echo (fake/large, low, build): and back"));
  await rests();
  await stage.page.getByRole("combobox", { name: "Permissions" }).selectOption({ label: "Plan" });
  await until("the mode", async () => (await active()).permissionMode === "plan");
  expect(await button("Open in a terminal").count()).toBe(0);
});

it("asks before the agent writes", async () => {
  await say("write from-helper.txt");
  await button("Allow").waitFor();
  assert(!existsSync(join(folder, "from-helper.txt")));
  await stage.shot("acp-permission");
  await button("Allow").click();
  await until("the file", async () => existsSync(join(folder, "from-helper.txt")));
  await rests();
});

it("goes on after a restart of the app", async () => {
  const before = await active();
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await until("the history", async () => (await log()).includes("hello there"));
  await say("after the restart");
  await until("the answer", async () => (await log()).includes("echo (fake/large, low, plan): after the restart"));
  await rests();
  expect(await active()).toMatchObject({ id: before.id, sessionId: before.sessionId });
  expect(kept()).toHaveLength(1);
});

it("lists its conversations and deletes them, but does not rename them", async () => {
  const { id } = await active();
  await stage.call("closeTab", id);
  await stage.sessions("Continue");
  const past = dialog("Session");
  // Opened again, the list shows at once what it had, and a click does not wait for the agent.
  await past.locator(".conversation").waitFor();
  await stage.page.keyboard.press("Escape");
  await stage.sessions("Continue");
  await past.locator(".conversation button").first().dblclick();
  await until("the conversation", async () => (await log()).includes("after the restart"));
  await rests();
  await stage.call("closeTab", (await active()).id);
  await stage.sessions("Continue");
  await button("Actions for the conversation “hello there”").click();
  const actions = stage.page.locator(".conversation .menu:popover-open").first();
  await actions.getByRole("button", { name: "Delete…" }).waitFor();
  await stage.shot("acp-past-actions");
  expect(await actions.getByRole("button", { name: /Rename|archive/i }).count()).toBe(0);
  await actions.getByRole("button", { name: "Hand over to another agent…" }).waitFor();
  await actions.getByRole("button", { name: "Delete…" }).click();
  await button("Delete for good").click();
  await until("nothing is left", async () => kept().length === 0);
  await past.locator(".conversation").waitFor({ state: "detached" });
  await stage.page.keyboard.press("Escape");
});

it("offers for its new chats what it has told while it ran", async () => {
  await button("Settings").click();
  const settings = dialog("Settings");
  await settings.getByRole("button", { name: "Agents and accounts", exact: true }).click();
  await settings.locator(".agents__entry", { hasText: "Helper" }).click();
  const helper = settings.getByRole("region", { name: "Helper" });
  await helper.getByLabel("Model").selectOption({ label: "Large" });
  await helper.getByLabel("Permissions").selectOption({ label: "Plan" });
  await stage.shot("settings-new-chats");
  await stage.page.keyboard.press("Escape");
  await stage.newSession("Helper");
  await say("as chosen");
  await until("the answer", async () => (await log()).includes("echo (fake/large, low, plan): as chosen"));
  await rests();
  await stage.call("closeTab", (await active()).id);
  const id = Object.keys((await stage.call("getState")).settings.newChats)[0];
  expect(id).toMatch(/^own:/);
  await stage.call("updateSettings", { newChats: {} });
});

it("starts the agent in a terminal, also from a path in quotes", async () => {
  const tab = await stage.newSession("Helper", "Terminal");
  await until("the program", async () => (await stage.output(tab)).includes("Welcome to Node.js"), 15_000);
  await stage.call("closeTab", tab.id);
});

it("keeps the tabs of an agent that was removed and says that it is unknown", async () => {
  const [{ id: provider }] = (await stage.call("getState")).settings.ownAgents;
  const tab = await stage.call("openChat", project.id, { provider });
  await say("last");
  await until("the answer", async () => (await log()).includes("last"));
  await rests();
  await stage.call("updateSettings", { ownAgents: [] });
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  expect((await stage.call("getState")).tabs.map(({ id }) => id)).toContain(tab.id);
  await stage.page.getByText("was removed from the settings").first().waitFor();
  await stage.shot("acp-removed");
  const window = await stage.sessions("New");
  await window.locator(".worker", { hasText: "Claude Code" }).first().waitFor();
  expect(await window.locator(".worker", { hasText: "Helper" }).count()).toBe(0);
  await stage.page.keyboard.press("Escape");
  // Nor is it among what was opened last.
  await button("New tab").click();
  await stage.page.locator(".menu:popover-open").getByRole("button", { name: "Browser", exact: true }).waitFor();
  expect(await stage.page.locator(".menu:popover-open", { hasText: "Helper" }).count()).toBe(0);
  await stage.page.keyboard.press("Escape");
  expect(stage.problems).toEqual([]);
});

it("takes nothing for an error that only its own end has cut off", async () => {
  for (const { id } of (await stage.call("getState")).tabs) await stage.call("closeTab", id);
  const late = { id: `own:${crypto.randomUUID()}`, name: "Late", command: `${program} --late` } as const;
  // The empty project asks it for its last conversations.
  await stage.call("updateSettings", { ownAgents: [late] });
  await stage.page.waitForTimeout(1500);
  await stage.app.close();
  await stage.start();
  expect(stage.problems).toEqual([]);
});
