import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import type { Tab, TerminalTab } from "../../src/shared/types";
import { by, CMD, inLinux, isLinux, LINUX, SHELL, saying, startStage, until } from "./harness";

const stage = await startStage("restore", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { project, linuxProject, folder, linuxFolder } = stage;
const sub = join(folder, "внутри проекта");
mkdirSync(sub);
inLinux(`mkdir '${linuxFolder}/a b'`);

const saved = async (tab: Tab) => {
  const found = (await stage.call("getState")).tabs.find(({ id }) => id === tab.id);
  assert(found?.kind === "terminal");
  return found;
};
const text = async (tab: Tab) => (await stage.output(tab)).replaceAll(/\r?\n/g, "");
/** Whether the label of the tab shows the sign of an agent. */
const signed = async ({ id }: Tab) =>
  (await stage.page.locator(`.tab-bar__tab[data-sort-id="${id}"] .provider-icon--claude`).count()) > 0;
const toast = () => stage.page.locator(".toast");
const summary = async () => {
  const { projects, tabs, activeTabs, activeProjectId, window, settings } = await stage.call("getState");
  return { projects, tabs, activeTabs, activeProjectId, window, settings };
};

/** Sends the window what Windows sends at a shutdown: the question first, then the end. */
async function endWindows(): Promise<void> {
  const handle = await stage.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].getNativeWindowHandle().readUInt32LE(),
  );
  const send = '[DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout';
  const script = [
    `Add-Type -Namespace Test -Name Window -MemberDefinition '${send}(IntPtr window, uint message, IntPtr first, IntPtr second, uint flags, uint wait, out IntPtr answer);'`,
    "$answer = [IntPtr]::Zero",
    `foreach ($step in @(0x11, 0), @(0x16, 1)) { [void][Test.Window]::SendMessageTimeout(${handle}, $step[0], $step[1], 0, 0, 5000, [ref]$answer) }`,
  ].join("; ");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    windowsHide: true,
    stdio: "pipe",
  });
}

/** Ends what Windows has not ended yet; the window may be gone already after the message. */
async function endRest(pids: number[]): Promise<void> {
  const app = stage.app.process();
  const ended = new Promise<void>((done) => (app.exitCode === null ? app.once("exit", () => done()) : done()));
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
    }
  }
  await ended;
}

let cmd: Tab;
let shell: Tab;
let linux: Tab;
let agent: Tab;
let other: Tab;

/** Every shell says where it is; the names of the variables are not in the answer. */
async function checkFolders(): Promise<void> {
  for (const [tab, command, answer] of [
    [cmd, by("echo here=%CD%=", 'echo "here=$PWD="'), `here=${sub}=`],
    [linux, 'echo "here=$PWD="', `here=${linuxFolder}/a b=`],
  ] as const) {
    await stage.showTab(tab);
    await until("the prompt", async () => /[>$#]\s*$/.test(await stage.output(tab)), 15_000);
    await stage.type(command);
    await until(`the folder of ${tab.title}`, async () => (await text(tab)).includes(answer));
  }
}

it("prepares tabs in other folders than the project and two conversations", async () => {
  cmd = await stage.openShell(project, CMD);
  await stage.type(`cd "${sub}"`);
  linux = await stage.openShell(linuxProject, LINUX);
  await stage.type("cd 'a b'");
  shell = await stage.openShell(project, SHELL);
  await stage.type(`cd "${sub}"; claude`);
  await until("the agent typed by hand", async () => (await stage.output(shell)).includes("messages=0"));
  await stage.type("by hand");
  const account = (await stage.call("getState")).accounts.find(({ name }) => name === "acc2");
  assert(account);
  await stage.call("shareAccount", project.id, account.id);
  other = await stage.call("openTerminal", project.id, { agent: "claude", accountId: account.id });
  await until("the agent under another account", async () => (await stage.output(other)).includes("messages=0"));
  await stage.showTab(other);
  await stage.type("under acc2");
  await until("its context", async () => (await saved(other)).context === 10);
  assert.equal((await saved(other)).accountId, account.id);
  agent = await stage.call("openTerminal", project.id, { agent: "claude" });
  await until("the agent of the app", async () => (await stage.output(agent)).includes("messages=0"));
  await stage.showTab(agent);
  await stage.type("/clear");
  await stage.type("one");
  await stage.type("two");
  await until("the folder of cmd", async () => (await saved(cmd)).cwd === sub);
  await until("the folder in WSL", async () => (await saved(linux)).cwd === `${linuxFolder}/a b`);
  await until("the conversation by hand", async () => (await saved(shell)).running?.cwd === sub);
  const first = (agent as TerminalTab).agent?.sessionId;
  await until("the new conversation", async () => (await saved(agent)).agent?.sessionId !== first);
  await until("the last context", async () => (await saved(agent)).context === 20);
});

it("brings everything back after a failure", async () => {
  await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 700));
  await until("the size", async () => (await stage.call("getState")).window.width === 900);
  // The state is written a moment after its change.
  await new Promise((done) => setTimeout(done, 800));
  const before = await summary();
  await stage.kill();
  await stage.start();
  await until("the message", async () => (await toast().innerText()).includes("ended with a crash"));
  assert.deepEqual(await summary(), before);
  const size = await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
  assert.deepEqual(size, [900, 700]);
  await until("the active conversation", async () => (await text(agent)).includes("messages=2"));
  await stage.showTab(other);
  await until("the other account", async () => /profile=\[.*acc2\] messages=1/.test(await text(other)));
  assert.equal((await saved(other)).context, 10);
  await stage.showTab(shell);
  await until("the conversation by hand", async () => (await text(shell)).includes("messages=1"));
  await checkFolders();
});

it("does the same after it was closed, without a message, but not for an agent the user has ended", async () => {
  await stage.showTab(shell);
  await stage.type("quit");
  await until("the end of the agent", async () => (await saved(shell)).running === undefined);
  // The sign tells what runs now, but a new shell starts the agent of the tab again.
  await stage.showTab(agent);
  await until("the sign", () => signed(agent));
  await stage.type("quit");
  await until("the sign of a shell", async () => !(await signed(agent)));
  await stage.app.close();
  await stage.start();
  await stage.showTab(agent);
  await until("the sign after a restart", () => signed(agent));
  assert.deepEqual(await toast().allInnerTexts(), []);
  await checkFolders();
  await stage.showTab(shell);
  await until("the prompt", async () => (await text(shell)).trimEnd().endsWith(by(`${sub}>`, "$")), 15_000);
  await stage.type(saying("only ", "a shell"));
  await until("the shell", async () => (await text(shell)).includes("only a shell"));
  assert(!(await text(shell)).includes("messages="));
});

it.runIf(!isLinux)(
  "goes on after a shutdown of Windows also with an agent that was ended before the app has heard of it",
  async () => {
    await stage.showTab(shell);
    await stage.type("claude");
    await until("the agent", async () => (await text(shell)).includes("messages=0"));
    await stage.type("before the shutdown");
    await until("the conversation is known", async () => (await saved(shell)).running !== undefined);
    const { projects, tabs } = await summary();
    await stage.type("quit");
    await until("the end of the agent", async () => (await saved(shell)).running === undefined);
    const pids = [await stage.app.evaluate(() => process.pid), await stage.corePid()];
    await endWindows();
    await endRest(pids);
    await stage.start();
    const after = await summary();
    assert.deepEqual(after.projects, projects);
    assert.deepEqual(
      after.tabs.map(({ id }) => id),
      tabs.map(({ id }) => id),
    );
    assert.deepEqual(await toast().allInnerTexts(), []);
    await stage.showTab(shell);
    await until("the conversation", async () => (await text(shell)).includes("messages=1"));
    await checkFolders();
  },
);

it("goes on with a conversation from the tab of a login, and does not ask for the login again", async () => {
  const [account] = (await stage.call("getState")).accounts;
  const who = { provider: account.provider, accountId: account.id, view: "terminal" } as const;
  // The account is logged out and its login waits for the user, or it would be over before they can do without the session.
  rmSync(join(stage.home, ".claude", ".credentials.json"));
  const ask = join(stage.home, ".claude", "ask");
  writeFileSync(ask, "");
  const login = await stage.call("loginFor", project.id, who);
  // The user wants only the login and no session after it.
  await stage.call("forgetNext", login.id);
  await stage.showTab(login);
  await until("the question", async () => (await text(login)).includes("Press Enter to log in"));
  rmSync(ask);
  await stage.type("");
  await until("the login", async () => (await text(login)).includes("logged in"));
  await stage.type("claude");
  await until("the agent", async () => (await text(login)).includes("messages=0"));
  await stage.type("after the login");
  await until("the conversation is known", async () => (await saved(login)).running !== undefined);
  // The shell of the open tab starts with the window, before its output is recorded.
  await stage.showTab(shell);
  await stage.app.close();
  await stage.start();
  await stage.showTab(login);
  await until("the conversation", async () => (await text(login)).includes("messages=1"));

  await stage.type("quit");
  await until("the end of the agent", async () => (await saved(login)).running === undefined);
  await stage.showTab(shell);
  await stage.app.close();
  await stage.start();
  await stage.showTab(login);
  await until("the prompt", async () => /[>$] *$/.test(await text(login)), 15_000);
  await new Promise((done) => setTimeout(done, 500));
  assert(!(await text(login)).includes("auth login"));
  await stage.call("closeTab", login.id);
});

it("goes on with the previous state if the file is damaged", async () => {
  const before = await summary();
  await stage.app.close();
  // This is what a power failure may leave.
  writeFileSync(join(stage.dataDir, "state.json"), Buffer.alloc(500));
  await stage.start();
  await until("the message", async () => (await toast().innerText()).includes("previous copy"));
  assert.deepEqual((await summary()).projects, before.projects);
  assert.deepEqual((await summary()).tabs, before.tabs);
});
