import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { accountOfTab } from "../../src/shared/accounts";
import { SHELL, startStage, until } from "./harness";

const stage = await startStage("chooser", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { page, project, home } = stage;

const field = () => page.getByRole("textbox", { name: "Message", exact: true });
async function say(text: string): Promise<void> {
  await field().fill(text);
  await page.keyboard.press("Enter");
}
const log = () => page.getByRole("log").innerText();
const active = async () => {
  const app = await stage.call("getState");
  const tab = app.tabs.find(({ id }) => id === app.activeTabs[project.id]);
  assert(tab?.kind === "chat" || tab?.kind === "terminal");
  return { ...tab, account: accountOfTab(app, tab)?.name };
};
const is = (state: string) => until(state, async () => (await stage.tabState(await active())) === state, 20_000);
const row = (list: Awaited<ReturnType<typeof stage.chooser>>, name: string) =>
  list.locator(".chooser__worker", { hasText: name });
const waiting = () => page.getByRole("region", { name: "Agent, account and model" });

it("goes on under another account of the agent with one click", async () => {
  await stage.call("setActiveProject", project.id);
  await stage.newSession("Claude Code", "Chat", "Main");
  await say("hello");
  await until("the answer", async () => (await log()).includes("profile .claude got: hello"));
  await is("idle");
  const { sessionId } = (await active()) as { sessionId?: string };
  const list = await stage.chooser();
  await row(list, "acc2").locator(".usage").waitFor();
  assert.equal(await row(list, "Main").getByRole("button").getAttribute("aria-current"), "true");
  await stage.shot("chooser");
  await row(list, "acc2").getByRole("button").click();
  await list.waitFor({ state: "detached" });
  await until("the other account", async () => (await active()).account === "acc2");
  await say("who are you");
  await until("the next answer", async () => (await log()).includes("profile .claude-acc2 got: who are you"));
  expect(await active()).toMatchObject({ sessionId });
  await is("idle");
});

it("waits for the end of the answer, and the queue goes to the next account", async () => {
  await say("pause");
  await is("working");
  await say("after that");
  let list = await stage.chooser();
  await row(list, "Main").getByRole("button").click();
  await stage.shot("chooser-works");
  await list.getByRole("button", { name: "After this answer" }).click();
  await waiting().getByText("When the agent has finished, Claude, Main goes on.").waitFor();
  await stage.shot("chooser-waits");
  await waiting().getByRole("button", { name: "Cancel" }).click();
  await waiting().waitFor({ state: "detached" });
  await until("the agent goes on with its queue", async () =>
    (await log()).includes("profile .claude-acc2 got: after that"),
  );
  await is("idle");
  await say("pause");
  await is("working");
  await say("after this");
  // Chosen once more, it is not forgotten.
  list = await stage.chooser();
  await row(list, "Main").getByRole("button").click();
  await list.getByRole("button", { name: "After this answer" }).click();
  await until("the first account", async () => (await active()).account === "Main", 20_000);
  await until("the queue", async () => (await log()).includes("profile .claude got: after this"));
  expect((await log()).split("The pause is over.")).toHaveLength(3);
  await waiting().waitFor({ state: "detached" });
  await is("idle");
});

it("stops the answer if the user does not want to wait", async () => {
  await say("slow");
  await is("working");
  await say("next one");
  const list = await stage.chooser();
  await row(list, "acc2").getByRole("button").click();
  await list.getByRole("button", { name: "Stop and switch" }).click();
  await until("the other account", async () => (await active()).account === "acc2");
  await until("the queue", async () => (await log()).includes("profile .claude-acc2 got: next one"));
  await is("idle");
});

it("logs in on the way, and the same chat goes on", async () => {
  await stage.call("addAccount", { provider: "claude", env: host.env, name: "fresh" });
  const { id } = await active();
  const list = await stage.chooser();
  await row(list, "fresh").getByText("not logged in").waitFor();
  await row(list, "fresh").getByRole("button", { name: "Log in" }).click();
  await until("the chat under the new account", async () => {
    const now = await active();
    return now.id === id && now.account === "fresh";
  });
  await say("and now");
  await until("the answer", async () => (await log()).includes("profile .claude-fresh got: and now"));
  const { tabs } = await stage.call("getState");
  assert.equal(tabs.filter((tab) => tab.kind === "terminal" && tab.login).length, 0);
  await is("idle");
});

it("offers the login in a chat that has lost it", async () => {
  // Claude Code goes on saying that it is logged in, but nobody accepts this login any more.
  writeFileSync(join(home, ".claude-fresh", ".credentials.json"), "refused");
  const { id } = await active();
  await say("account");
  const card = page.getByRole("region", { name: "Claude, fresh" });
  await card.getByText("Claude, fresh: not logged in").waitFor();
  await stage.shot("chat-login");
  await card.getByRole("button", { name: "Log in" }).click();
  await until("the login tab", async () => (await active()).id !== id);
  await until("the chat again", async () => (await active()).id === id, 20_000);
  await card.waitFor({ state: "detached" });
  await is("idle");
  await say("account");
  await until("the answer", async () => (await log()).includes("logged in as .claude-fresh"));
});

it("says how to install an agent that is missing", async () => {
  const { id } = await stage.call("openChat", project.id, { provider: "opencode" });
  const card = page.getByRole("region", { name: "OpenCode" });
  await card.getByRole("button", { name: "How to install" }).waitFor();
  await card.getByRole("button", { name: "Start again" }).waitFor();
  assert.equal(await page.getByText("The agent is not running.").count(), 0);
  await stage.shot("chat-install");
  await stage.call("closeTab", id);
});

it("shows the account of a terminal beside the tabs, and changes it in the window", async () => {
  const tab = await stage.newSession("Claude Code", "Terminal", "Main");
  await until("the agent starts", async () => (await stage.output(tab)).includes("profile=[] messages=0"));
  await is("idle");
  const control = page.getByRole("button", { name: "Agent and account: Claude, Main" });
  await control.click();
  const dialog = page.getByRole("dialog", { name: "Agent and account of this terminal" });
  const change = dialog.getByRole("button", { name: "Switch", exact: true });
  assert(await change.isDisabled());
  // Neither pages nor another view: this is about one session.
  assert.equal(await dialog.getByRole("button", { name: "Continue", exact: true }).count(), 0);
  await dialog.locator(".worker", { hasText: "acc2" }).getByRole("radio").check();
  await stage.shot("terminal-session");
  await change.click();
  await page.getByRole("button", { name: "Agent and account: Claude, acc2" }).waitFor();
  // An ordinary terminal has none, and the menu of a tab neither.
  await stage.openShell(project, SHELL);
  await until("no control", async () => (await page.getByRole("button", { name: /^Agent and account/ }).count()) === 0);
  await page.locator(".tab-bar__tab--active .tab-label").click({ button: "right" });
  const menu = page.locator(".menu:popover-open");
  // The menu gets its items only after it has opened.
  await menu.getByRole("button", { name: "Close", exact: true }).waitFor();
  expect(await menu.getByRole("button").allInnerTexts()).toEqual(["Rename", "Close"]);
  await page.keyboard.press("Escape");
  expect(stage.problems).toEqual([]);
});
