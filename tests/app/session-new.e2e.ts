import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { accountOfTab } from "../../src/shared/accounts";
import { startStage, until } from "./harness";

const stage = await startStage("session-new", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { page, project } = stage;

const button = (name: string) => page.getByRole("button", { name, exact: true });
const dialog = () => page.getByRole("dialog", { name: "Session" });
const row = (text: string) => dialog().locator(".worker", { hasText: text });
const radio = (name: string) => dialog().getByRole("radio", { name, exact: true });
const opened = async () => {
  const app = await stage.call("getState");
  const tab = app.tabs.find(({ id }) => id === app.activeTabs[app.activeProjectId ?? ""]);
  assert(tab?.kind === "chat" || tab?.kind === "terminal");
  return { kind: tab.kind, id: tab.id, account: accountOfTab(app, tab)?.name };
};
async function openWindow(): Promise<void> {
  await button("New tab").click();
  await button("Session with an agent…").click();
  await dialog().waitFor();
}

it("shows who can work, and what is missing with a way to it", async () => {
  await stage.call("setActiveProject", project.id);
  await stage.call("addAccount", { provider: "claude", env: host.env, name: "fresh" });
  await openWindow();
  await row("Main").getByText("ready", { exact: true }).waitFor();
  await row("acc2").getByText("ready", { exact: true }).waitFor();
  await row("fresh").getByText("not logged in").waitFor();
  assert(await row("fresh").getByRole("radio").isDisabled());
  await row("fresh").getByRole("button", { name: "Log in" }).waitFor();
  // The computer of the tests has none.
  await row("OpenCode").getByText("not installed").waitFor();
  await row("OpenCode").getByRole("button", { name: "How to install" }).waitFor();
  assert(await row("Main").getByRole("radio").isChecked());
  await stage.shot("session-new");
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(800, 560));
  await until("the narrow window", async () => (await page.evaluate(() => innerWidth)) < 900);
  await stage.shot("session-new-narrow");
  const over = await dialog().evaluate((box) => box.scrollWidth - box.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1360, 860));
});

it("opens what is chosen, and begins with it the next time", async () => {
  await row("acc2").click();
  await radio("Terminal").check();
  await dialog().getByRole("button", { name: "Open", exact: true }).click();
  await dialog().waitFor({ state: "detached" });
  const first = await until("the terminal", async () => {
    const tab = await opened().catch(() => undefined);
    return tab?.kind === "terminal" ? tab : undefined;
  });
  assert.equal(first.account, "acc2");

  await openWindow();
  assert(await row("acc2").getByRole("radio").isChecked());
  assert(await radio("Terminal").isChecked());
  // Without another choice one key is enough.
  await page.keyboard.press("Enter");
  await until("the second", async () => (await opened()).id !== first.id);
  expect(await opened()).toMatchObject({ kind: "terminal", account: "acc2" });

  await openWindow();
  await row("Main").click();
  await radio("Chat").check();
  await page.keyboard.press("Enter");
  await until("the chat", async () => (await opened()).kind === "chat");
  assert.equal((await opened()).account, "Main");
  const { projects } = await stage.call("getState");
  expect(projects.find(({ id }) => id === project.id)?.recent?.map(({ view }) => view)).toEqual(["chat", "terminal"]);
});

it("logs in where it is needed", async () => {
  await openWindow();
  await row("fresh").getByRole("button", { name: "Log in" }).click();
  await dialog().waitFor({ state: "detached" });
  const tab = await until("the login", async () => {
    const { tabs } = await stage.call("getState");
    return tabs.find((one) => one.kind === "terminal" && one.login);
  });
  await until("its end", async () => (await stage.output(tab)).includes("logged in"), 15_000);
  await openWindow();
  await row("fresh").getByText("ready", { exact: true }).waitFor();
});

it("goes from the new sessions to those there are, and to another project", async () => {
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("type"));
  await dialog().getByRole("button", { name: "Continue", exact: true }).click();
  await dialog().getByRole("searchbox").waitFor();
  // The keys work on every page at once.
  await until("the focus in the search", async () => (await focused()) === "search");
  await dialog().getByRole("button", { name: "New", exact: true }).click();
  await until("the focus in the list", async () => (await focused()) === "radio");
  await dialog().getByLabel("Project").selectOption(stage.linuxProject.id);
  await until("only its own accounts", async () => (await row("acc2").count()) === (host.env === "linux" ? 1 : 0));
  await stage.shot("session-new-linux");
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "detached" });
  assert.deepEqual(stage.problems, []);
});
