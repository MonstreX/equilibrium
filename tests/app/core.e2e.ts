import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Background } from "../../src/main/background";
import { host } from "../../src/main/env/host";
import type { Receive } from "../../src/main/link/client";
import { readKey } from "../../src/main/link/place";
import type { Api, Events } from "../../src/shared/api";
import type { ChatTab, Project, Tab, TerminalTab } from "../../src/shared/types";
import { until } from "./harness";
import { AGENTS_DIR } from "./setup";

/**
 * The built core without a window, on the computer it runs on: what has to work both in Windows and in Linux (stage 9a).
 * Nothing here may name a system.
 */
const ROOT = resolve(import.meta.dirname, "../..");
const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-core-")));
const [dataDir, home, folder] = ["data", "home", "мой проект"].map((name) => join(root, name));
const scripts = join(ROOT, "resources", "shell");

const receive = vi.fn<Receive>();
const lost = vi.fn();
const events = { receive, lost, hangs: async () => "end" as const };
const newApp = () => new Background({ dataDir, script: join(ROOT, "out", "main", "core.js"), scripts }, events);
let app = newApp();
let project: Project;
let terminal: Tab;
let chat: Tab;

async function call<K extends keyof Api>(method: K, ...args: Parameters<Api[K]>): Promise<ReturnType<Api[K]>> {
  const reply = await app.call(method, args);
  if (!reply.ok) throw new Error(`${method}: ${reply.error}`);
  return reply.value as ReturnType<Api[K]>;
}

const told = <K extends keyof Events>(event: K) =>
  receive.mock.calls.filter(([name]) => name === event).map(([, payload]) => payload as Events[K]);
const printed = (tab: Tab) =>
  told("termData")
    .filter(({ tabId }) => tabId === tab.id)
    .map(({ data }) => data)
    .join("");
const now = async <T extends Tab>(tab: Tab) => (await call("getState")).tabs.find(({ id }) => id === tab.id) as T;
const attach = (tab: Tab) => call("termAttach", tab.id, { cols: 100, rows: 30 });

async function say(text: string): Promise<string> {
  await call("chatSend", chat.id, { text, images: [] });
  const isDone = async () => JSON.stringify((await call("chatOpen", chat.id)).items).includes(text);
  await until(`the message ${text}`, isDone, 20_000);
  await until(`the end of ${text}`, async () => (await call("getTabStates"))[chat.id] === "idle", 20_000);
  return JSON.stringify((await call("chatOpen", chat.id)).items);
}

beforeAll(async () => {
  // PowerShell puts its cache into the first folder; without it the cache would go into the current one.
  for (const made of [join(home, "AppData", "Local"), join(folder, "sub")]) mkdirSync(made, { recursive: true });
  // A login shell may begin with a PATH of its own, to which the files of the user add theirs.
  writeFileSync(join(home, ".profile"), `PATH="${dirname(process.execPath)}:$PATH"\n`);
  execFileSync("git", ["init", "-q", "-b", "trunk", folder]);
  // The user's own agents and profiles are out of reach, as in the other live tests.
  const own = { HOME: home, USERPROFILE: home, APPDATA: join(root, "appdata"), HISTFILE: "/dev/null" };
  Object.assign(process.env, own, { PATH: [AGENTS_DIR, process.env.PATH].join(delimiter) });
  const { kept } = await app.start();
  expect(kept).toBe(false);
  project = await call("addProject", { path: folder, env: host.env });
});

afterAll(async () => {
  await app.quit();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

it("offers the shells of the computer, and runs one in the folder of the project", async () => {
  expect((await call("listEnvs"))[0]).toBe(host.env);
  expect((await call("listShells")).some(({ env }) => env === host.env)).toBe(true);
  terminal = await call("openTerminal", project.id, {});
  await attach(terminal);
  await call("termWrite", terminal.id, `node -p "'an'+'swer'"\r`);
  await until("the answer of the program", async () => printed(terminal).includes("answer"), 20_000);
  await call("termWrite", terminal.id, "cd sub\r");
  await until("the new folder", async () => (await now<TerminalTab>(terminal)).cwd === join(folder, "sub"));
});

it("talks to an agent in the folder of the project", async () => {
  chat = await call("openChat", project.id, { provider: "claude" });
  await call("chatOpen", chat.id);
  expect(await say("hello there")).toContain("got: hello there");
  expect(await say("where")).toContain(JSON.stringify(`${process.platform} ${folder}`).slice(1, -1));
});

it("knows what has changed in git", async () => {
  writeFileSync(join(folder, "новый.txt"), "x");
  const status = await until("the new file", async () => {
    const found = await call("gitStatus", project.id);
    return JSON.stringify(found).includes("новый.txt") && found;
  });
  expect(JSON.stringify(status)).toContain("trunk");
  expect((await call("listDir", project.id, "")).map(({ name }) => name)).toEqual(
    expect.arrayContaining(["sub", "новый.txt"]),
  );
});

it("brings the agent to the pages of the browser", async () => {
  receive.mockImplementation((event, payload) => {
    if (event !== "browserOrder") return;
    app.tell("browserDone", (payload as { id: string }).id, { problem: "no window in this test" });
  });
  expect(await say("browse read")).toContain("no window in this test");
});

it("ends the programs with a core that is killed, and the next one goes on", async () => {
  await call("termWrite", terminal.id, `node -e "console.log('pid'+process.pid+'.');setInterval(()=>{},1000)"\r`);
  const [, pid] = await until("the program", async () => printed(terminal).match(/pid(\d+)\./), 20_000);
  const { sessionId } = await now<ChatTab>(chat);
  // What has changed is saved a moment later.
  await new Promise((done) => setTimeout(done, 1000));
  process.kill((await readKey(dataDir))?.pid ?? 0, "SIGKILL");
  await until("the end of the program", async () => (await host.commandLine(Number(pid))) === null, 20_000);
  expect(lost).toHaveBeenCalledTimes(1);

  receive.mockClear();
  app = newApp();
  const { state, kept } = await app.start();
  expect(kept).toBe(false);
  expect(state.tabs.map(({ id }) => id)).toEqual(expect.arrayContaining([terminal.id, chat.id]));
  expect((await now<TerminalTab>(terminal)).cwd).toBe(join(folder, "sub"));
  await attach(terminal);
  await call("termWrite", terminal.id, `node -p "'at'+process.cwd().length"\r`);
  await until("the old folder", async () => printed(terminal).includes(`at${join(folder, "sub").length}`), 20_000);
  const items = await say("and again");
  expect(items).toContain("got: hello there");
  expect(items).toContain("got: and again");
  expect((await now<ChatTab>(chat)).sessionId).toBe(sessionId);
});

it("lets the core go on without the app, and finds it again", async () => {
  const next = newApp();
  expect((await next.start()).kept).toBe(true);
  app = next;
  expect(await say("still here")).toContain("got: still here");
});
