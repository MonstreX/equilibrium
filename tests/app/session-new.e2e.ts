import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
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
  await stage.sessions("New");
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
  // The button stands right below a short list, and the window does not jump from page to page.
  const place = async (one: ReturnType<typeof row>) => {
    const box = await one.boundingBox();
    return { top: box?.y ?? Number.NaN, end: (box?.y ?? Number.NaN) + (box?.height ?? Number.NaN) };
  };
  const last = await place(dialog().locator(".worker").last());
  const open = await place(dialog().getByRole("button", { name: "Open", exact: true }));
  expect(open.top - last.end).toBeLessThan(40);
  const { top } = await place(dialog());
  await dialog().getByRole("button", { name: "Resume", exact: true }).click();
  await dialog().getByRole("searchbox").waitFor();
  await stage.shot("session-continue-short");
  expect((await place(dialog())).top).toBe(top);
  expect(await dialog().locator(".session__pages").getByRole("button").allInnerTexts()).toEqual(["Resume", "New"]);
  await dialog().getByRole("button", { name: "New", exact: true }).click();
  await row("fresh").getByRole("button", { name: "Log in" }).waitFor();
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
  expect(projects.find(({ id }) => id === project.id)?.recent).toMatchObject([{ view: "chat" }, { view: "terminal" }]);

  // The menu begins with both, and one click opens the same again.
  await button("New tab").click();
  const recent = page.getByRole("group", { name: "Recent" }).getByRole("button");
  await recent.first().waitFor();
  expect(await recent.allInnerTexts()).toEqual([
    expect.stringMatching(/Claude Code, Main\s+chat/),
    expect.stringMatching(/Claude Code, acc2\s+terminal/),
  ]);
  await stage.shot("new-tab-recent");
  const { id } = await opened();
  await recent.nth(1).click();
  await until("the same terminal", async () => (await opened()).id !== id);
  expect(await opened()).toMatchObject({ kind: "terminal", account: "acc2" });
});

const login = () => page.getByRole("region", { name: "Log in" });
const barTitles = () => page.locator(".tab-bar .tab-label__title").allInnerTexts();
/** The tab of the login is under the same account: only when it is gone, the session is there. */
async function loginIsOver(): Promise<void> {
  const hasLogin = async () => (await stage.call("getState")).tabs.some((tab) => tab.kind === "terminal" && tab.login);
  await until("the end of the login", async () => !(await hasLogin()), 20_000);
  await login().waitFor({ state: "detached" });
}

it("logs in where it is needed, and then opens the session in the place of the login", async () => {
  const before = (await barTitles()).length;
  await openWindow();
  await row("fresh").getByRole("button", { name: "Log in" }).click();
  await dialog().waitFor({ state: "detached" });
  await login().getByText("After the login: Claude, fresh, terminal.").waitFor();
  await loginIsOver();
  expect(await opened()).toMatchObject({ kind: "terminal", account: "fresh" });
  await until("one tab more", async () => (await barTitles()).length === before + 1);
  await openWindow();
  await row("fresh").getByText("ready", { exact: true }).waitFor();
});

it("adds an account on the way to a session", async () => {
  await radio("Terminal").check();
  await dialog().getByRole("button", { name: "Add an account…" }).click();
  await until("the focus in the name", () =>
    dialog()
      .getByLabel("Name of the new account")
      .evaluate((one) => one === document.activeElement),
  );
  await dialog().getByRole("button", { name: "Back", exact: true }).click();
  await radio("Terminal").check();
  await dialog().getByRole("button", { name: "Add an account…" }).click();
  await dialog().getByLabel("Name of the new account").fill("later");
  await stage.shot("session-add-account");
  await page.keyboard.press("Enter");
  await dialog().waitFor({ state: "detached" });
  await loginIsOver();
  expect(await opened()).toMatchObject({ kind: "terminal", account: "later" });
});

it("keeps the tab of a login if the user does not want the session any more", async () => {
  const next = { provider: "claude", view: "chat" } as const;
  const { accounts } = await stage.call("getState");
  const account = accounts.find(({ name }) => name === "later");
  if (!account?.dir) assert.fail("no profile");
  // The login has not worked: the agent says so again.
  rmSync(join(account.dir, ".credentials.json"));
  // It waits for the user, or it would be over before it is seen.
  writeFileSync(join(account.dir, "ask"), "");
  const tab = await stage.call("loginFor", project.id, { ...next, accountId: account.id });
  await stage.showTab(tab);
  await login().waitFor();
  await stage.shot("login-next");
  await login().getByRole("button", { name: "Cancel" }).click();
  await login().waitFor({ state: "detached" });
  await until("the question", async () => (await stage.output(tab)).includes("Press Enter to log in"), 15_000);
  await stage.showTab(tab);
  await page.keyboard.press("Enter");
  await until("the login itself", async () => (await stage.output(tab)).includes("logged in"), 15_000);
  await page.waitForTimeout(1500);
  assert.equal((await opened()).id, tab.id);
  await openWindow();
});

it("goes from the new sessions to those there are, and to another project", async () => {
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("type"));
  await dialog().getByRole("button", { name: "Resume", exact: true }).click();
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
