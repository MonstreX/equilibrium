import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { inLinux, SHELL, startStage, until } from "./harness";

const stage = await startStage("empty-project", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { page, project, linuxProject } = stage;

const empty = () => page.locator(".empty-project");
const entry = (name: string) => empty().getByRole("button", { name, exact: true });
const active = async (projectId = project.id) => {
  const { tabs, activeTabs } = await stage.call("getState");
  return tabs.find(({ id }) => id === activeTabs[projectId]);
};
async function closeAll(): Promise<void> {
  for (const { id } of (await stage.call("getState")).tabs) await stage.call("closeTab", id);
  await empty().waitFor();
}
const finder = () => page.getByRole("dialog", { name: "Open file" });
const files = () => finder().getByRole("list", { name: "Files" }).getByRole("button");

it("offers in a project without tabs what the menu has", async () => {
  await stage.call("setActiveProject", project.id);
  await empty().waitFor();
  await stage.shot("empty-project-new");
  await entry("Terminal").click();
  await until("a terminal", async () => (await active())?.kind === "terminal");
  await empty().waitFor({ state: "detached" });
  await closeAll();
  await entry("Browser").click();
  await until("a browser", async () => (await active())?.kind === "browser");
  await closeAll();
  await stage.call("updateProject", project.id, {
    commands: [{ id: "one", name: "Server", command: "echo ready", shell: SHELL }],
  });
  await entry("Commands of the project").click();
  await page.locator(".menu:popover-open").getByRole("button", { name: "Server", exact: true }).click();
  await until("the command", async () => (await active())?.title === "Server");
  await closeAll();
  await entry("Session with an agent…").click();
  await page.getByRole("dialog", { name: "Session" }).waitFor();
  await page.keyboard.press("Escape");
});

it("opens a file by a part of its name, with the keys as well", async () => {
  mkdirSync(join(stage.folder, "src", "cart"), { recursive: true });
  writeFileSync(join(stage.folder, "src", "cart", "total.ts"), "export const total = 1;\n");
  writeFileSync(join(stage.folder, "src", "total-of-all.ts"), "export {};\n");
  await entry("Open file…").click();
  await finder().waitFor();
  await page.keyboard.type("total");
  await until("both files", async () => (await files().count()) === 2);
  await stage.shot("find-file");
  await page.keyboard.press("ArrowDown");
  const second = await files().nth(1).getAttribute("title");
  await page.keyboard.press("Enter");
  await finder().waitFor({ state: "detached" });
  const tab = await until("the file", active);
  assert(tab.kind === "file");
  assert.equal(tab.path, second);

  await stage.plus("Open file…");
  await page.keyboard.type("no such name");
  await finder().getByText("No such file").waitFor();
  // Nothing to open: the window stays.
  await page.keyboard.press("Enter");
  await finder().waitFor();
  await page.keyboard.press("Escape");
  await finder().waitFor({ state: "detached" });
});

it("finds files of a project in Linux", async () => {
  inLinux(`mkdir -p ${stage.linuxFolder}/deep && echo hi > ${stage.linuxFolder}/deep/notes.md`);
  await stage.call("setActiveProject", linuxProject.id);
  await empty().waitFor();
  await entry("Open file…").click();
  await page.keyboard.type("notes");
  await files().first().click();
  const tab = await until("the file", () => active(linuxProject.id));
  assert(tab.kind === "file");
  assert.equal(tab.path, "deep/notes.md");
  await stage.call("closeTab", tab.id);
  await stage.call("setActiveProject", project.id);
});

it("goes on with one of the last conversations as it was left", async () => {
  await closeAll();
  const tab = await stage.newSession("Claude Code", "Terminal", "acc2");
  await until("the agent", async () => (await stage.output(tab)).includes("messages=0"));
  await until("the agent rests", async () => (await stage.tabState(tab)) === "idle");
  await stage.showTab(tab);
  await stage.type("count the cart");
  await until("the answer", async () => (await stage.output(tab)).includes("got count the cart"));
  await until("the agent rests", async () => (await stage.tabState(tab)) === "idle");
  await closeAll();
  const last = empty().getByRole("region", { name: "Continue" });
  await last.getByRole("listitem").first().waitFor();
  await stage.shot("empty-project");
  await last.getByRole("listitem").first().getByRole("button").click();
  const again = await until("the conversation", active);
  assert(again.kind === "terminal" && tab.kind === "terminal");
  assert.equal(again.agent?.sessionId, tab.agent?.sessionId);
  const { accounts } = await stage.call("getState");
  assert.equal(accounts.find(({ id }) => id === again.accountId)?.name, "acc2");
  await until("its messages", async () => (await stage.output(again)).includes("messages=1"));
  await closeAll();
  await last.getByRole("button", { name: "All conversations…" }).click();
  await page.getByRole("dialog", { name: "Session" }).getByRole("searchbox").waitFor();
  await page.keyboard.press("Escape");
  // The window has stopped its own search only, and the list is still there.
  await last.getByRole("listitem").first().waitFor();
  expect(stage.problems).toEqual([]);
});
