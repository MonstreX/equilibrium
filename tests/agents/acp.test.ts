import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ownModule } from "../../src/main/agents/acp";
import type { AgentEvents, ChatAgent, ChatOptions, Search } from "../../src/main/chat/agent";
import type { ChatInfo, ChatItem } from "../../src/shared/types";

// Many of these tests start several programs one after another, and other tests run beside them.
vi.setConfig({ testTimeout: 40_000 });

const FAKE = join(import.meta.dirname, "..", "app", "fake-acp.mjs");
const moduleWith = (more = "") =>
  ownModule({ id: "own:1", name: "Fake", command: `"${process.execPath}" "${FAKE}"${more}` });

let root: string;
let folder: string;
let path: string;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "ade-acp-")));
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

let agent: ChatAgent | undefined;
let items: Map<string, ChatItem>;
let info: Partial<ChatInfo>;
let taken: string[];
const ended = vi.fn();
const events: AgentEvents = {
  item: (item) => items.set(item.id, item),
  info: (patch) => Object.assign(info, patch),
  taken: (id) => taken.push(id),
  reset: vi.fn(),
  limits: vi.fn(),
  ended,
};
const closed: Promise<void>[] = [];
const started = (one: { once(event: "close", done: () => void): unknown }) =>
  void closed.push(new Promise((done) => one.once("close", done)));

beforeEach(() => {
  folder = mkdtempSync(join(root, "kept-"));
  path = mkdtempSync(join(root, "project-"));
  vi.stubEnv("ADE_FAKE_ACP", folder);
  [items, info, taken] = [new Map(), {}, []];
  ended.mockClear();
});
afterEach(async () => {
  agent?.close();
  if (agent) await vi.waitFor(() => expect(ended).toHaveBeenCalled(), 5000);
  agent = undefined;
});

function begin(more: { sessionId?: string; options?: ChatOptions; as?: string } = {}): ChatAgent {
  const { sessionId = "", options = {}, as = "" } = more;
  const start = { env: "win" as const, path, profile: null, sessionId, resume: sessionId !== "", options, vars: {} };
  agent = moduleWith(as && ` --${as}`).chat.start({ ...start, started }, events);
  return agent;
}

/** An agent that does not end by itself is ended a while later, and the test must not end before that. */
const gone = () => closed.at(-1);
const say = (text: string) => agent?.send({ id: text, text, images: [] });
const texts = (type: ChatItem["type"]) =>
  [...items.values()].flatMap((item) => (item.type === type && "text" in item ? item.text : []));
const answered = (text: string) =>
  vi.waitFor(() => {
    expect(texts("text")).toContain(text);
    expect(info.status).toBe("idle");
  }, 5000);
const asked = () =>
  vi.waitFor(() => {
    const item = [...items.values()].find((one) => one.type === "permission");
    if (item?.type !== "permission") throw new Error("Nothing is asked");
    expect(info.status).toBe("attention");
    return item;
  }, 5000);

describe("a chat with an agent of the Agent Client Protocol", () => {
  it("shows thoughts and answers, and tells what can be chosen", async () => {
    begin({ options: { model: "fake/large", effort: "max" } });
    say("hello");
    await answered("echo (fake/large, max, build): hello");
    expect(texts("thinking")).toEqual(["thinking"]);
    expect(taken).toEqual(["hello"]);
    expect(info).toMatchObject({ model: "fake/large", effort: "max", permissionMode: "build", contextPercent: 25 });
    expect(info).toMatchObject({ modes: ["build", "plan"], modeNames: { build: "Build", plan: "Plan" } });
    expect(info.models).toEqual([
      { id: "fake/small", name: "Small" },
      { id: "fake/large", name: "Large" },
    ]);
    expect(info).toMatchObject({ efforts: ["low", "high", "max"], hasNoModels: false });
    const commands = [{ name: "compact", description: "Compact the session" }];
    await vi.waitFor(() => expect(info.commands).toEqual(commands));
    const report = await agent?.report();
    expect(report).toMatchObject({ version: "9.9.1", models: [{ input: 10, output: 5, cacheRead: 3, costUsd: 0.25 }] });
  });

  it("changes the model, the effort and the mode, but only to what the agent offers", async () => {
    const chat = begin();
    expect(await chat.configure({ effort: "max" })).toEqual({ effort: "low" });
    expect(await chat.configure({ model: "fake/large", permissionMode: "plan" })).toEqual({
      ...{ model: "fake/large", permissionMode: "plan" },
    });
    expect(await chat.configure({ effort: "max" })).toEqual({ effort: "max" });
    say("now");
    await answered("echo (fake/large, max, plan): now");
  });

  it("asks before an action and passes the answer on", async () => {
    begin();
    say("write a.txt");
    const item = await asked();
    expect(item).toMatchObject({ tool: "Write", input: { file_path: join(path, "a.txt"), content: "hello" } });
    expect(item.always).toBe("Always allow writing");
    expect(agent?.answer(item.id, { kind: "allow" })).toMatchObject({ answer: "allowed" });
    await answered("written");
    expect(existsSync(join(path, "a.txt"))).toBe(true);
    const tools = [...items.values()].filter(({ type }) => type === "tool");
    expect(tools).toMatchObject([{ name: "Write", status: "done", result: "written" }]);
  });

  it("asks about every file that an action changes", async () => {
    begin();
    say("patch");
    const item = await asked();
    const edits = ["one.txt", "two.txt"].map((name) => ({
      ...{ file_path: join(path, name), old_string: "", new_string: name },
    }));
    expect(item).toMatchObject({ tool: "AcpEdit", input: { edits }, reason: "Two files at once" });
    agent?.answer(item.id, { kind: "allow" });
    await answered("patch: once");
  });

  it("refuses an action with a reason, which follows as a message", async () => {
    begin();
    say("write b.txt");
    const { id } = await asked();
    expect(agent?.answer(id, { kind: "deny", message: "not there" })).toMatchObject({ answer: "denied" });
    await answered("echo (fake/small, low, build): not there");
    expect(texts("text")).toContain("not written: no");
    expect(texts("user")).toEqual(["not there"]);
    expect(existsSync(join(path, "b.txt"))).toBe(false);
  });

  it("stops the work, also in the middle of a question, and goes on with the next message", async () => {
    begin();
    say("slow");
    say("after");
    await vi.waitFor(() => expect(info.status).toBe("working"), 5000);
    expect(taken).toEqual(["slow"]);
    await agent?.interrupt();
    await answered("echo (fake/small, low, build): after");
    expect([...items.values()].filter(({ type }) => type === "notice")).toMatchObject([{ level: "info" }]);
    say("write c.txt");
    const { id } = await asked();
    await agent?.interrupt();
    await vi.waitFor(() => expect(info.status).toBe("idle"));
    expect(items.get(id)).toMatchObject({ answer: "denied" });
    expect(existsSync(join(path, "c.txt"))).toBe(false);
  });

  it("shows an error of the agent and goes on after it", async () => {
    begin();
    say("fail");
    say("again");
    await answered("echo (fake/small, low, build): again");
    expect(texts("notice")).toEqual(["The model is not there"]);
  });

  it("says that the agent has ended in the middle of its work", async () => {
    begin();
    say("die");
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith(expect.stringContaining("Fake")), 5000);
    agent = undefined;
  });

  it("works with an agent that can only talk", async () => {
    begin({ as: "plain" });
    say("hello");
    await answered("echo (fake/small, low, build): hello");
    expect(info).toMatchObject({ models: [], hasNoModels: true, modes: [], permissionMode: "" });
    expect(await agent?.configure({ model: "fake/large" })).toEqual({ model: undefined });
    agent?.send({ id: "p", text: "look", images: [{ mediaType: "image/png", base64: "AA==" }] });
    await vi.waitFor(() => expect(texts("notice")).toEqual([expect.stringContaining("Fake takes no pictures")]));
  });

  it("begins no turn before the choices of the user are in force", async () => {
    begin({ as: "slow", options: { model: "fake/large", permissionMode: "plan" } });
    // The conversation is open, and the model is being set.
    await vi.waitFor(() => expect(info.commands).toBeDefined(), { timeout: 5000, interval: 5 });
    say("do it");
    await answered("echo (fake/large, low, plan): do it");
    const chosen = agent?.configure({ permissionMode: "build" });
    await Promise.resolve();
    say("and now");
    await answered("echo (fake/large, low, build): and now");
    expect(await chosen).toEqual({ permissionMode: "build" });
  });

  it("begins no turn before a choice made while the agent is being started", async () => {
    begin({ as: "slow" });
    const chosen = agent?.configure({ permissionMode: "plan" });
    say("do it");
    await answered("echo (fake/small, low, plan): do it");
    expect(await chosen).toEqual({ permissionMode: "plan" });
    expect(texts("text")).toHaveLength(1);
  });

  it("keeps the last of several choices", async () => {
    begin({ as: "slow" });
    const choices = ["plan", "build"].map((permissionMode) => agent?.configure({ permissionMode }));
    say("do it");
    await answered("echo (fake/small, low, build): do it");
    expect((await Promise.all(choices)).at(-1)).toEqual({ permissionMode: "build" });
    expect(texts("notice")).toEqual([]);
  });

  it("does not send what the user has stopped while the agent was being started", async () => {
    begin({ as: "slow" });
    say("stopped");
    await agent?.interrupt();
    expect([taken, info.status]).toEqual([["stopped"], "idle"]);
    expect(items.size).toBe(1);
    say("the next");
    await answered("echo (fake/small, low, build): the next");
    expect(texts("text")).toHaveLength(1);
  });

  it("does not call an action allowed if the agent offers only a permission for good", async () => {
    begin({ as: "always" });
    say("write d.txt");
    const item = await asked();
    expect(item.onlyAlways).toBe(true);
    expect(agent?.answer(item.id, { kind: "allow" })).toMatchObject({ answer: "denied" });
    await answered("not written: cancelled");
  });

  it("says that the reason of a refusal was not heard if the agent has ended", async () => {
    begin();
    say("write die.txt");
    const { id } = await asked();
    agent?.answer(id, { kind: "deny", message: "not there" });
    await vi.waitFor(() => expect(ended).toHaveBeenCalled(), 5000);
    agent = undefined;
    const said = [...items.values()].filter(({ type }) => type === "user" || type === "notice");
    expect(said).toMatchObject([
      { text: "not there" },
      { level: "error", text: expect.stringContaining("this reason") },
    ]);
    expect(said[0]).not.toHaveProperty("queued");
  });

  it("says at once why an agent cannot begin, and ends one that stays", async () => {
    begin({ as: "login" });
    say("hello");
    await vi.waitFor(() => expect(ended).toHaveBeenCalledExactlyOnceWith("Authentication required"), 2500);
    agent = undefined;
    await gone();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("goes on with what is in force if the agent does not take a saved model", async () => {
    begin({ as: "refuse", options: { model: "fake/large" } });
    say("hello");
    await answered("echo (fake/small, low, build): hello");
    expect(texts("notice")).toEqual(["fake/large needs a login"]);
    expect(info.model).toBe("fake/small");
  });

  it("sends nothing that was waiting if the agent does not take the chosen permissions", async () => {
    begin({ as: "refuse", options: { permissionMode: "plan" } });
    say("write e.txt");
    await vi.waitFor(() => expect(taken).toEqual(["write e.txt"]), 5000);
    await vi.waitFor(() => expect(info).toMatchObject({ status: "idle", permissionMode: "build" }));
    expect(texts("notice")).toEqual(["plan needs a login", expect.stringContaining("have not been sent")]);
    say("anew");
    await answered("echo (fake/small, low, build): anew");
    expect(texts("text")).toHaveLength(1);
    const refused = agent?.configure({ permissionMode: "plan" });
    await Promise.resolve();
    say("write f.txt");
    await expect(refused).rejects.toThrow("plan needs a login");
    expect(taken.at(-1)).toBe("write f.txt");
    expect(texts("text")).toHaveLength(1);
  });

  it("tells the reason once if the agent ends while a saved choice is being set", async () => {
    begin({ as: "dies", options: { model: "fake/large", permissionMode: "plan" } });
    say("hello");
    await vi.waitFor(() => expect(ended).toHaveBeenCalledExactlyOnceWith("it broke"), 5000);
    agent = undefined;
    await new Promise((done) => setTimeout(done, 50));
    expect([texts("notice"), taken]).toEqual([[], []]);
  });

  it.each(["dies", "login"])("keeps a choice for the next start if this one fails: %s", async (as) => {
    begin({ as, options: { model: "fake/large", permissionMode: "build" } });
    const chosen = agent?.configure({ permissionMode: "plan" });
    await vi.waitFor(() => expect(ended).toHaveBeenCalled(), 5000);
    agent = undefined;
    expect(await chosen).toEqual({ permissionMode: "plan" });
    await gone();
  });

  it("tells the reason that stands beside the message of an error", async () => {
    begin({ as: "login --sdk" });
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith("Internal error: Authentication required"), 5000);
    agent = undefined;
    await gone();
    expect(await moduleWith(" --sdk").chat.load("win", path, "lost")).toBeNull();
  });

  it("goes on after messages without content", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
    begin({ as: "odd" });
    say("hello");
    await answered("echo (fake/small, low, build): hello");
    expect(report).toHaveBeenCalledTimes(1);
    report.mockRestore();
  });

  it("knows the modes and the models of an agent that tells them in the older way", async () => {
    const chat = begin({ as: "modes" });
    await vi.waitFor(() => expect(info.modes).toEqual(["build", "plan"]), 5000);
    expect(info).toMatchObject({ permissionMode: "build", modeNames: { build: "BUILD", plan: "PLAN" } });
    const models = ["fake/small", "fake/large"].map((id) => ({ id, name: id.toUpperCase() }));
    expect(info).toMatchObject({ model: "fake/small", models, hasNoModels: false });
    expect(await chat.configure({ model: "fake/large" })).toEqual({ model: "fake/large" });
    expect(await chat.configure({ permissionMode: "plan" })).toEqual({ permissionMode: "plan" });
    say("now");
    await answered("echo (fake/large, low, plan): now");
    await chat.configure({ permissionMode: "build" });
    // The agent changes it itself.
    say("to plan");
    await answered("echo (fake/large, low, plan): to plan");
    expect(info.permissionMode).toBe("plan");
  });
});

describe("saved conversations of such an agent", () => {
  const { sessions, load } = moduleWith().chat;
  const hold = async (...said: string[]) => {
    ended.mockClear();
    begin();
    for (const text of said) say(text);
    await answered(`echo (fake/small, low, build): ${said.at(-1)}`);
    agent?.close();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith(undefined), 5000);
    agent = undefined;
    return info.sessionId ?? "";
  };

  it("leaves nothing behind if nothing was said, and gives no number then", async () => {
    begin();
    await vi.waitFor(() => expect(readdirSync(folder)).toHaveLength(1), 5000);
    await vi.waitFor(() => expect(info.models).toHaveLength(2));
    expect(info.sessionId).toBeUndefined();
    agent?.close();
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith(undefined), 5000);
    agent = undefined;
    expect(readdirSync(folder)).toEqual([]);
  });

  it("lists all pages of a project", async () => {
    const ids = [await hold("one", "two"), await hold("three"), await hold("four")];
    const found = await sessions.list("win", path);
    expect(found.map(({ sessionId }) => sessionId).sort()).toEqual([...ids].sort());
    expect(found.find(({ sessionId }) => sessionId === ids[0])).toMatchObject({
      ...{ title: "one", folder: path, env: "win", provider: "own:1", isArchived: false },
    });
    expect(await sessions.list("win", join(root, "other"))).toEqual([]);
  });

  it("reads a conversation and goes on with it", async () => {
    const sessionId = await hold("one", "two");
    const loaded = await load("win", path, sessionId);
    const said = loaded?.items.map((item) => ("text" in item ? [item.type, item.text] : []));
    expect(said?.slice(0, 2)).toEqual([
      ["user", "one"],
      ["text", "echo (fake/small, low, build): one"],
    ]);
    expect(said).toHaveLength(4);
    expect(loaded?.items.some((item) => "streaming" in item && item.streaming)).toBe(false);

    items.clear();
    begin({ sessionId });
    say("more");
    await answered("echo (fake/small, low, build): more");
    // The window has the older messages already.
    expect(texts("text")).toHaveLength(1);
  });

  it("deletes a conversation, but does not rename it", async () => {
    const [kept, removed] = [await hold("one"), await hold("two")];
    await sessions.remove("win", removed);
    expect((await sessions.list("win", path)).map(({ sessionId }) => sessionId)).toEqual([kept]);
    await expect(sessions.remove("win", removed)).rejects.toThrow();
    expect(await load("win", path, removed)).toBeNull();
    await expect(sessions.rename("win", kept, "x")).rejects.toThrow("Fake");
  });

  it("does not take a conversation for missing that the agent cannot open", async () => {
    const id = await hold("one");
    await expect(moduleWith(" --unusable").chat.load("win", path, id)).rejects.toThrow("Model acme/large not found");
  });

  it("says what an agent cannot do with a conversation", async () => {
    const id = await hold("one");
    const forgetful = await moduleWith(" --forgetful").chat.load("win", path, id);
    expect(forgetful).toEqual({ items: [], problem: expect.stringContaining("cannot show") });
    expect(await moduleWith(" --plain").chat.load("win", path, id)).toEqual({ items: [], isOver: true });
    items.clear();
    begin({ as: "plain", sessionId: id });
    say("anew");
    await answered("echo (fake/small, low, build): anew");
    expect(texts("notice")).toEqual([expect.stringContaining("a new one begins")]);
    expect(info.sessionId).not.toBe(id);
  });

  it("has none with an agent that keeps none, or that is not installed", async () => {
    expect(await moduleWith(" --plain").chat.sessions.list("win")).toEqual([]);
    const missing = ownModule({ id: "own:2", name: "Missing", command: "surely-not-installed --acp" });
    expect(await missing.chat.sessions.list("win")).toEqual([]);
    await expect(missing.chat.load("win", path, "x")).rejects.toThrow("Missing");
  });
});

describe("a script of Windows", () => {
  const script = (folder: string, line: string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "agentx.cmd"), `@echo off\r\n${line}\r\n`);
  };
  const versionOf = async (command: string) => {
    agent = ownModule({ id: "own:1", name: "Script", command }).chat.start(
      {
        ...{ env: "win", path, profile: null, sessionId: "", resume: false, options: {}, vars: {} },
        started: () => undefined,
      },
      events,
    );
    return (await agent.report()).version;
  };

  it("is started from PATH, and never one of the project with the same name", async () => {
    const tools = join(root, "my tools");
    script(tools, `"${process.execPath}" "${FAKE}" %*`);
    script(path, "exit 7");
    vi.stubEnv("PATH", `${tools};${process.env.PATH}`);
    // It makes cmd leave the current folder out by itself, and the app does not set it.
    vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);
    expect(await versionOf("agentx --acp")).toBe("9.9.1");
  });

  it("is ended with the program behind it", async () => {
    const tools = join(root, "staying tools");
    script(tools, `"${process.execPath}" "${FAKE}" --login`);
    const own = ownModule({ id: "own:1", name: "Script", command: `"${join(tools, "agentx.cmd")}"` });
    const file = join(root, "pid");
    vi.stubEnv("ADE_FAKE_PID", file);
    const isGone = () => {
      const pid = Number(readFileSync(file, "utf8"));
      expect(pid).toBeGreaterThan(0);
      expect(() => process.kill(pid, 0)).toThrow();
    };
    expect(await own.chat.sessions.list("win", path)).toEqual([]);
    expect(isGone).toThrow();
    await vi.waitFor(isGone, 15_000);
    // Also if the user ends the search in the middle.
    rmSync(file);
    const search = new AbortController();
    const listed = own.chat.sessions.list("win", path, { signal: search.signal } as Search);
    await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 15_000, interval: 5 });
    search.abort();
    await listed;
    await vi.waitFor(isGone, 15_000);
  });

  it("may stand in a folder with a space and take words with spaces", async () => {
    const tools = join(root, "more tools");
    script(tools, `if not "%~2"=="two words" exit 7\r\n"${process.execPath}" "${FAKE}"`);
    expect(await versionOf(`"${join(tools, "agentx.cmd")}" --acp "two words"`)).toBe("9.9.1");
  });
});
