import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { windowsToWsl } from "../../src/main/env/paths";
import type { ChatTab, Tab, TerminalTab } from "../../src/shared/types";
import { installCodex, NO_NETWORK } from "./codex-guard";
import { codexConfig, startModel } from "./codex-model.mjs";
import { DISTRO, inLinux, startStage, until } from "./harness";

/** The real Codex with profiles of the test and a stand-in for the model. */
const PROFILES = [".codex", ".codex-work"];
const stage = await startStage("codex", (home) => {
  installCodex(join(home, "..", "codex"));
  for (const profile of PROFILES) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "test" }));
  }
});
const { project } = stage;
const model = await startModel();
const { port } = model.address() as AddressInfo;
for (const profile of PROFILES) {
  const folders = [stage.folder, stage.folder.toLowerCase()];
  // With this setting Codex would ask a model instead of the user; the chat must not let it.
  const settings = `approvals_reviewer = "auto_review"\n${codexConfig(port, folders)}`;
  writeFileSync(join(stage.home, profile, "config.toml"), settings);
}
afterAll(() => model.close());

const button = (name: string) => stage.page.getByRole("button", { name, exact: true });
const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const log = () => stage.page.getByRole("log").innerText();
async function say(text: string): Promise<void> {
  await field().fill(text);
  await stage.page.keyboard.press("Enter");
}
const saved = async <T extends Tab>(tab: T) => (await stage.call("getState")).tabs.find(({ id }) => id === tab.id) as T;
/** What a look into the saved conversation shows. */
async function seen(sessionId: string): Promise<string[]> {
  const ref = { env: host.env, folder: stage.folder, provider: "codex", sessionId } as const;
  const { items } = await stage.call("lookInto", crypto.randomUUID(), ref);
  return items.flatMap((item) => (item.type === "user" || item.type === "text" ? `${item.type}: ${item.text}` : []));
}
const idle = async (tab: Tab) => until("the agent rests", async () => (await stage.tabState(tab)) === "idle", 20_000);
const said = (tab: Tab, text: RegExp) =>
  until(`"${text}" in the terminal`, async () => text.test(await stage.output(tab)), 25_000);

/** Sends a message in a terminal. Codex takes Enter soon after fast typing for a part of a paste, so it is repeated. */
async function tell(tab: Tab, message: string): Promise<void> {
  await stage.page.waitForTimeout(500);
  await stage.page.keyboard.type(message);
  const answer = new RegExp(`echo:\\s*${message.replaceAll(" ", "\\s*")}`);
  let pressed = 0;
  await until(
    `the answer to "${message}"`,
    async () => {
      if (Date.now() - pressed > 3000) {
        await stage.page.waitForTimeout(500);
        await stage.page.keyboard.press("Enter");
        pressed = Date.now();
      }
      return answer.test(await stage.output(tab));
    },
    25_000,
  );
}

/** Another Codex, not of the app, opens the conversation and keeps it until its input ends. */
async function holdThread(threadId: string): Promise<ChildProcess> {
  const script = join(stage.dataDir, "codex", "node_modules", "@openai", "codex", "bin", "codex.js");
  const other = spawn(process.execPath, [script, "app-server"], {
    env: { ...process.env, CODEX_HOME: join(stage.home, ".codex") },
    cwd: stage.folder,
    windowsHide: true,
  });
  const send = (message: object) => other.stdin.write(`${JSON.stringify(message)}\n`);
  let answers = "";
  other.stdout.on("data", (text) => {
    answers += text;
  });
  send({ id: 1, method: "initialize", params: { clientInfo: { name: "other", version: "1" } } });
  await until("the other Codex", async () => answers.includes('"id":1'));
  send({ method: "initialized" });
  send({ id: 2, method: "thread/resume", params: { threadId } });
  await until("its answer", async () => answers.includes('"id":2'));
  assert(answers.includes('"id":2,"result"'), answers);
  return other;
}

let chat: ChatTab;
await stage.call("setActiveProject", project.id);

it("never starts under the profile of the user", () => {
  const { CODEX_HOME: _home, ...env } = process.env;
  for (const file of ["codex.cmd", "node_modules/@openai/codex/bin/codex.js"]) {
    const path = join(stage.dataDir, "codex", file);
    const args = file.endsWith(".js") ? [process.execPath, path] : ["cmd.exe", "/d", "/c", path];
    for (const profile of [{}, { CODEX_HOME: join(stage.dataDir, "elsewhere") }]) {
      const { status, stderr } = spawnSync(args[0], [...args.slice(1), "--version"], {
        env: { ...env, ...profile },
        encoding: "utf8",
      });
      assert.equal(status, 3);
      expect(stderr).toContain("REFUSED");
    }
  }
});

it("talks in a chat and acts only after a permission", async () => {
  chat = (await stage.newSession("Codex")) as ChatTab;
  assert.equal(chat.provider, "codex");
  await say("hello there");
  await until("the answer", async () => (await log()).includes("echo: hello there"), 25_000);
  await idle(chat);
  assert.equal((await saved(chat)).title, "hello there");
  // The same number that Codex itself shows in the terminal, see below.
  await stage.page.locator(".composer__bar .usage__part--context", { hasText: "31%" }).waitFor();
  await stage.page.locator(".tab-bar__tab--active .provider-icon--codex").waitFor();

  const made = join(stage.folder, "made.txt");
  await say("run New-Item made.txt");
  await button("Allow").waitFor();
  assert.equal(await stage.tabState(chat), "attention");
  assert.equal(existsSync(made), false);
  await stage.shot("codex-permission");
  await button("Deny").click();
  await idle(chat);
  assert.equal(existsSync(made), false);
  await say("run New-Item made.txt");
  await button("Allow").click();
  await until("the file", async () => existsSync(made));
  await until("the end of the answer", async () => (await log()).includes("the tool said"));
  await idle(chat);
});

it("answers a side question from a copy of the conversation", async () => {
  const before = await log();
  const panel = stage.page.getByRole("region", { name: "Side question", exact: true });
  await say("/side what is done?");
  await panel.getByText(/echo: .*what is done\?$/s).waitFor();
  await say("/btw and then?");
  await panel.getByText(/Question: what is done\?.*and then\?$/s).waitFor();
  await stage.shot("codex-aside");
  await stage.page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await log(), before);
  assert.equal((await stage.call("listSessions", { projectId: project.id }, "codex")).sessions.length, 1);
});

it("shows its tokens and its session in the panel", async () => {
  const before = await log();
  await say("/usage");
  const usage = stage.page.getByRole("region", { name: "Usage", exact: true });
  await usage.locator(".meter", { hasText: /Context\s*\d+%/ }).waitFor();
  await usage.locator("tbody tr").first().waitFor();
  // The account of the test has no plan.
  await usage.getByText("The limits of this account are not known.").waitFor();
  await usage.getByRole("button", { name: "Status", exact: true }).click();
  const { sessionId } = await saved(chat);
  const status = stage.page.getByRole("region", { name: "Status", exact: true });
  await status.getByText(String(sessionId)).waitFor();
  await status.getByText(/^Codex \d+\.\d+/).waitFor();
  await status.locator(".info__server", { hasText: "ade-browser connected" }).waitFor();
  // Without a plan there are no limits, and the panel tells what Codex has said about it.
  await status.getByText(/^The agent did not tell all: .*rate limits/).waitFor();
  await stage.page.keyboard.press("Escape");
  await stage.page.locator(".info").waitFor({ state: "detached" });
  assert.equal(await log(), before);
});

it("shows the steps Codex has set itself", async () => {
  await say("plan look around, write it, try it");
  const tasks = stage.page.getByRole("region", { name: "Tasks", exact: true });
  await tasks.getByText("1 of 3").waitFor();
  const steps = await tasks.getByRole("listitem").allTextContents();
  assert.deepEqual(steps, ["look around, done", "write it, in progress", "try it, to do"]);
  await idle(chat);
  await stage.shot("codex-tasks");
});

it("does not lose messages with line ends of Unicode", async () => {
  await say("left\u2028right");
  await until("the answer", async () => /echo: left\s*right/.test(await log()));
  await idle(chat);
});

it("compacts the conversation instead of telling the model so", async () => {
  await say("/compact");
  await stage.page.getByText("The conversation was compacted to free up context.").waitFor();
  await idle(chat);
  await say("after the compaction");
  await until("the answer", async () => (await log()).includes("echo: after the compaction"));
  await idle(chat);
  assert.doesNotMatch(await log(), /echo: \/compact/);
});

it("stops an answer and goes on with the message in the queue", async () => {
  await stage.call("updateSettings", { duringWork: "queue" });
  await say("slow");
  await until("the first words", async () => (await log()).includes("part 1"));
  await say("after that");
  await stage.page.getByText("queued").waitFor();
  await button("Stop").click();
  await until("the next answer", async () => (await log()).includes("echo: after that"));
  await idle(chat);
  await stage.call("updateSettings", { duringWork: "answer" });
});

it("takes a message that waits into the answer by a click", async () => {
  await stage.call("updateSettings", { duringWork: "queue" });
  await say("run New-Item hurried.txt");
  await button("Deny").waitFor({ timeout: 25_000 });
  await say("hurry up");
  await button("Send now").click();
  await stage.page.getByText("queued for the next step").waitFor();
  await button("Allow").click();
  await until("the answer to it", async () => (await log()).includes("echo: hurry up"), 25_000);
  await idle(chat);
  assert.equal(await stage.page.getByText("queued").count(), 0);
  await stage.call("updateSettings", { duringWork: "answer" });
});

it("takes a message into the answer that is under way", async () => {
  await say("run New-Item joined.txt");
  await button("Deny").waitFor({ timeout: 25_000 });
  await field().fill("also this");
  await button("Send into the answer").click();
  await stage.page.getByText("queued").waitFor();
  await button("Allow").click();
  await until("the answer to it", async () => (await log()).includes("echo: also this"), 25_000);
  await idle(chat);
  assert.equal(await stage.page.getByText("queued").count(), 0);
});

it("goes on with the conversation after a failure", async () => {
  const { sessionId } = await saved(chat);
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await until("the history", async () => (await log()).includes("echo: hello there"), 25_000);
  // Codex does not save its steps, but the tab knows them.
  await stage.page.getByRole("region", { name: "Tasks", exact: true }).getByText("1 of 3").waitFor();
  await idle(chat);
  await say("once more");
  await until("the next answer", async () => (await log()).includes("echo: once more"), 25_000);
  assert.equal((await saved(chat)).sessionId, sessionId);
  await idle(chat);
});

it("says that another program has the conversation open, and goes on after its end", async () => {
  const { sessionId = "" } = await saved(chat);
  await stage.call("closeTab", chat.id);
  const other = await holdThread(sessionId);
  chat = (await stage.call("openChat", project.id, { provider: "codex", sessionId })) as ChatTab;
  const note = stage.page.getByText(/^This conversation is open in another program/);
  await note.waitFor({ timeout: 30_000 });
  assert(!(await log()).includes("active writer"));
  await stage.shot("codex-held");
  const end = new Promise((done) => other.once("exit", done));
  other.stdin?.end();
  await end;
  await button("Start again").click();
  await idle(chat);
  await say("free again");
  await until("the answer", async () => (await log()).includes("echo: free again"), 25_000);
  assert.equal((await saved(chat)).sessionId, sessionId);
  await idle(chat);
});

it("keeps full rights out of the settings of Codex after a new start", async () => {
  await stage.call("chatConfigure", chat.id, { permissionMode: "bypassPermissions" });
  await say("with all rights");
  await until("the answer", async () => (await log()).includes("echo: with all rights"));
  await idle(chat);
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await until("the history", async () => (await log()).includes("echo: with all rights"), 25_000);
  await stage.call("chatConfigure", chat.id, { permissionMode: "default" });
  await say("run New-Item second.txt");
  await button("Deny").click({ timeout: 25_000 });
  await idle(chat);
  assert.equal(existsSync(join(stage.folder, "second.txt")), false);
});

it("leaves the question of a subagent to the user, also after the end of the main turn", async () => {
  const made = join(stage.folder, "sub.txt");
  await say("spawn run New-Item sub.txt");
  await button("Allow").waitFor({ timeout: 25_000 });
  await until("the end of the main turn", async () => (await log()).includes("agent_id"));
  await stage.page.waitForTimeout(1500);
  assert.equal(await stage.tabState(chat), "attention");
  assert.equal(existsSync(made), false);
  await button("Allow").click();
  await until("the file", async () => existsSync(made));
  await idle(chat);
});

it("shows a command and a subagent that go on after the answer, and stops them", async () => {
  const panel = stage.page.getByRole("region", { name: "In the background" });
  const row = (text: RegExp) => panel.getByRole("listitem").filter({ hasText: text });
  await say("leave ping -n 40 127.0.0.1");
  await button("Allow").click({ timeout: 25_000 });
  await row(/Command\s*ping -n 40/).waitFor({ timeout: 25_000 });
  await until("the end of the answer", async () => (await stage.tabState(chat)) === "background");
  // It goes on, so its card is not one of a failure.
  const card = stage.page.locator(".tool-card", { hasText: "ping -n 40" });
  await card.locator(".tool-card__state--running").waitFor();
  await say("spawn slow");
  await row(/Subagent\s*slow/).waitFor({ timeout: 25_000 });
  await until("the end of the answer", async () => (await stage.tabState(chat)) === "background");
  await stage.shot("codex-background");
  await panel.getByRole("button", { name: "Stop: slow" }).click();
  await row(/Subagent/).waitFor({ state: "detached" });
  await panel.getByRole("button", { name: "Stop: ping" }).click();
  await panel.waitFor({ state: "detached" });
  await idle(chat);
});

it("stops an answer that has not begun yet", async () => {
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await until("the history", async () => (await log()).includes("echo: with all rights"), 25_000);
  await say("slow");
  await button("Stop").click();
  await until("the end", async () => (await log()).trimEnd().endsWith("Stopped."), 25_000);
  await idle(chat);
});

it("continues under another account of Codex", async () => {
  const { accounts } = await stage.call("getState");
  const work = accounts.find(({ provider, name }) => provider === "codex" && name === "work");
  assert(work);
  assert.deepEqual(await stage.call("switchAccount", project.id, work.id, { tabId: chat.id }), { status: "ok" });
  const [main, own] = PROFILES.map((profile) => realpathSync(join(stage.home, profile, "sessions")));
  assert.equal(own, main);
  await say("from the other account");
  await until("the answer", async () => (await log()).includes("echo: from the other account"), 25_000);
  await idle(chat);
  // The list is that of the main profile.
  const { sessions: past } = await stage.call("listSessions", { projectId: project.id }, "codex");
  const { sessionId = "" } = await saved(chat);
  expect(past.map((one) => one.sessionId)).toContain(sessionId);
  const words = await seen(sessionId);
  expect(words.slice(-2)).toEqual(["user: from the other account", "text: echo: from the other account"]);
  // Its agent writes the handoff while the conversation is open, under either account.
  for (const writer of [{ accountId: work.id }, {}]) {
    const past = {
      env: host.env,
      folder: stage.folder,
      projectId: project.id,
      provider: "codex",
      sessionId,
      title: "",
    } as const;
    const made = await stage.call("handOver", past, { projectId: project.id, provider: "claude" }, { writer });
    assert(made.kind === "chat");
    const name = made.draft?.match(/HANDOFF\S*\.md/)?.[0] ?? "";
    const text = readFileSync(join(stage.folder, name), "utf8");
    expect(text).toContain("Codex has written this for you");
    // All of the conversation, whoever went on with it last.
    expect(text).toMatch(/known: [^\n]*; echo: from the other account\n$/);
    await stage.call("closeTab", made.id);
  }
  expect(await seen(sessionId)).toEqual(words);
  await stage.call("setActiveTab", project.id, chat.id);
});

it("renames a conversation, has it in the archive and deletes it", async () => {
  const short = (await stage.call("openChat", project.id, { provider: "codex" })) as ChatTab;
  await say("a short one");
  await until("the answer", async () => (await log()).includes("echo: a short one"), 25_000);
  await idle(short);
  const { sessionId = "" } = await saved(short);
  const ref = { env: host.env, provider: "codex", sessionId } as const;
  const known = async () => {
    const lists = await Promise.all([
      stage.call("listSessions", { env: host.env }, "codex"),
      stage.call("listSessions", { projectId: project.id }, "codex"),
    ]);
    const [all, own] = lists.map((list) => list.sessions.find((one) => one.sessionId === sessionId));
    if (!own && !all) return undefined;
    assert(own && all);
    // Two servers of Codex may round its times to different seconds.
    expect(Math.abs(own.updatedAt - all.updatedAt)).toBeLessThanOrEqual(1000);
    assert.deepEqual({ ...own, createdAt: 0, updatedAt: 0 }, { ...all, createdAt: 0, updatedAt: 0 });
    return all;
  };
  expect(await known()).toMatchObject({ projectId: project.id, title: "a short one", isArchived: false });
  await expect(stage.call("deleteSession", ref)).rejects.toThrow("Close this tab first");
  await stage.call("closeTab", short.id);
  await stage.call("renameSession", ref, "The short one");
  expect(await known()).toMatchObject({ title: "The short one", size: expect.any(Number), model: expect.any(String) });
  await stage.call("archiveSession", ref, true);
  expect(await known()).toMatchObject({ title: "The short one", isArchived: true });
  // Its file is not where the other account looks for it, but it can be read and asked under both.
  expect(await seen(sessionId)).toEqual(["user: a short one", "text: echo: a short one"]);
  // Also in the archive the words are found, the last ones first.
  const found = async () =>
    (await stage.call("findTexts", "SHORT on")).find((one) => one.provider === "codex" && one.sessionId === sessionId);
  await until("its texts", async () => (await stage.call("readTexts", { env: host.env }, "codex")).left === 0);
  expect(await found()).toMatchObject({ count: 2, quote: expect.stringContaining("a short one") });
  const { accounts } = await stage.call("getState");
  for (const { id: accountId } of accounts.filter(({ provider }) => provider === "codex")) {
    const past = { ...ref, folder: stage.folder, projectId: project.id, title: "" };
    const to = { projectId: project.id, provider: "claude" } as const;
    const made = await stage.call("handOver", past, to, { writer: { accountId } });
    assert(made.kind === "chat");
    const text = readFileSync(join(stage.folder, made.draft?.match(/HANDOFF\S*\.md/)?.[0] ?? ""), "utf8");
    expect(text).toContain("echo: a short one");
    await stage.call("closeTab", made.id);
    expect(await known()).toMatchObject({ isArchived: true });
  }
  await stage.call("archiveSession", ref, false);
  expect(await known()).toMatchObject({ isArchived: false });
  await stage.call("deleteSession", ref);
  expect(await found()).toBeUndefined();
  expect(await known()).toBeUndefined();
  await stage.call("setActiveTab", project.id, chat.id);
});

it("knows the conversation in a terminal and goes on with it after a failure", async () => {
  const tab = (await stage.newSession("Codex", "Terminal")) as TerminalTab;
  await until("the title", async () => (await saved(tab)).context !== undefined, 25_000);
  await stage.showTab(tab);
  await tell(tab, "in the terminal");
  await until("the number", async () => (await saved(tab)).agent?.sessionId !== undefined, 20_000);
  await until("the context", async () => (await saved(tab)).context === 31);
  await idle(tab);
  await stage.shot("codex-terminal");
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await stage.showTab(tab);
  await said(tab, /echo:\s*in\s*the\s*terminal/);
  expect(await stage.output(tab)).toContain(`codex resume ${(await saved(tab)).agent?.sessionId}`);
  await stage.call("closeTab", tab.id);
});

it.each(["cmd", "gitbash", "powershell"])("knows a conversation the user has started in %s", async (shell) => {
  const tab = (await stage.openShell(project, shell)) as TerminalTab;
  await stage.showTab(tab);
  await stage.type("codex");
  await until("the title", async () => (await saved(tab)).context !== undefined, 25_000);
  await tell(tab, `by hand in ${shell}`);
  await until("the conversation", async () => (await saved(tab)).running?.provider === "codex", 25_000);
  await stage.page.locator(".tab-bar__tab--active .provider-icon--codex").waitFor();
  await idle(tab);
  await stage.page.keyboard.press("Control+c");
  await stage.page.waitForTimeout(300);
  await stage.page.keyboard.press("Control+c");
  let isAnswered = false;
  const hasEnded = async () => {
    // Codex may end with the first key already. The second one then goes to cmd, which asks about the file it runs.
    if (!isAnswered && /\bY\b.*\bN\b.*\?\s*$/.test(await stage.output(tab))) {
      isAnswered = true;
      await stage.type("Y");
    }
    return (await saved(tab)).running === undefined;
  };
  await until("the end of the agent", hasEnded, 15_000);
  await stage.call("closeTab", tab.id);
});

it("talks to the Codex inside of WSL", async () => {
  const home = `${stage.linuxHome}`;
  const real = inLinux("bash -lic 'command -v codex; command -v node' 2>/dev/null").split("\n");
  const [codex, node] = real.slice(-2);
  const guard = 'case "$CODEX_HOME" in /tmp/ade-test-*) ;; *) exit 3;; esac';
  const apart = Object.entries(NO_NETWORK).map(([name, value]) => `export ${name}=${value}`);
  const script = [
    `#!/bin/sh`,
    guard,
    ...apart,
    `PATH="${node.replace(/\/node$/, "")}:$PATH" exec "${codex}" "$@"`,
  ].join("\\n");
  inLinux(`mkdir -p ${home}/.codex && printf '${script}\\n' > ${home}/bin/codex && chmod +x ${home}/bin/codex`);
  const inside = spawn("wsl.exe", [
    ...["-d", DISTRO, "--exec", node],
    ...[windowsToWsl(join(import.meta.dirname, "codex-model.mjs")), "serve"],
  ]);
  try {
    const port = await new Promise<string>((ready) => inside.stdout.once("data", (data) => ready(String(data).trim())));
    const config = join(stage.dataDir, "wsl-config.toml");
    writeFileSync(config, codexConfig(port, [stage.linuxFolder]));
    inLinux(`cp '${windowsToWsl(config)}' ${home}/.codex/config.toml`);
    const tab = (await stage.call("openChat", stage.linuxProject.id, { provider: "codex" })) as ChatTab;
    await say("hello from Linux");
    await until("the answer", async () => (await log()).includes("echo: hello from Linux"), 30_000);
    await idle(tab);
    const { sessions: past } = await stage.call("listSessions", { projectId: stage.linuxProject.id }, "codex");
    expect(past.map(({ title }) => title)).toEqual(["hello from Linux"]);
    await stage.call("closeTab", tab.id);
  } finally {
    inside.stdin.end();
  }
});
