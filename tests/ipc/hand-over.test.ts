import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Chats } from "../../src/main/chat/chats";
import type { Loaded } from "../../src/main/chat/past";
import type { AgentWatch } from "../../src/main/ipc/agent-watch";
import { ChatDesk } from "../../src/main/ipc/chats";
import { Store } from "../../src/main/store";
import type { Terminals } from "../../src/main/terminal/terminals";
import type { PastConversation } from "../../src/shared/api";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem, ProviderId, SideAnswer } from "../../src/shared/types";

let root: string;
let folder: string;
let store: Store;
let desk: ReturnType<ChatDesk["handlers"]>;
let saved: Loaded | null;
const tell = vi.fn();
const load = vi.fn(async (..._asked: unknown[]) => saved);
const check = vi.fn(async (..._asked: unknown[]) => undefined);
const askSaved = vi.fn(
  async (
    ..._asked: [ProviderId, saved: object, question: string, AbortSignal, tell: (problem: string) => void]
  ): Promise<SideAnswer> => ({ text: "" }),
);

beforeEach(() => {
  setLanguage("en");
  vi.clearAllMocks();
  root = mkdtempSync(join(tmpdir(), "ade-state-"));
  folder = mkdtempSync(join(tmpdir(), "ade-over-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: folder, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  const account = (id: string, provider: ProviderId, dir: string | null) => ({
    id,
    name: id,
    provider,
    env: "win",
    dir,
  });
  const accounts = [account("c", "claude", null), account("x", "codex", null), account("x2", "codex", "D:/x2")];
  store.state.accounts = accounts as typeof store.state.accounts;
  const names: Partial<Record<ProviderId, string>> = { claude: "Claude", codex: "Codex" };
  const chats = { provider: (id: ProviderId) => ({ name: names[id], load, sessions: { check } }), askSaved };
  desk = new ChatDesk(
    store,
    chats as unknown as Chats,
    {} as Terminals,
    {} as AgentWatch,
    { ownAccount: (_project, id) => id },
    tell,
    { bringBack: async () => undefined },
  ).handlers();
  const items = [
    { id: "1", type: "user", text: "build it" },
    { id: "2", type: "text", text: "half is done" },
  ];
  saved = { items: items as ChatItem[] };
});
afterEach(() => {
  store.flush();
  for (const made of [root, folder]) rmSync(made, { recursive: true, force: true });
});

const files = () => readdirSync(folder);
const written = () => readFileSync(join(folder, "HANDOFF.md"), "utf8");
const past = (provider: ProviderId): PastConversation => ({
  ...{ projectId: "p", env: "win", folder, provider, sessionId: "s", title: "The shop" },
});
const toCodex = { projectId: "p", provider: "codex" } as const;

it("hands a conversation of Codex over to Claude, with the tasks of its open chat", async () => {
  const open = await desk.openChat("p", { provider: "codex", sessionId: "s" });
  const tasks = [{ id: "t", text: "write tests", doing: "writing", status: "pending" }];
  Object.assign(store.tab(open.id), { tasks });
  const tab = await desk.handOver(past("codex"), { projectId: "p", provider: "claude", accountId: "c" }, {});
  expect(tab).toMatchObject({ kind: "chat", provider: "claude", accountId: "c", title: "The shop" });
  expect(tab).toMatchObject({ draft: "Read HANDOFF.md in the project folder and go on with this work." });
  expect(tab).toMatchObject({ sessionId: undefined });
  expect(written()).toContain("a conversation of the user with Codex");
  expect(written()).toContain("## Tasks\n\n- [ ] write tests\n");
  expect(written()).toContain("half is done");
  // Any of the accounts may have gone on with it last.
  expect(load).toHaveBeenCalledWith("win", folder, "s", [null, "D:/x2"], undefined);
});

it("looks into a conversation under every account that may have gone on with it", async () => {
  const ref = { env: "win", folder, sessionId: "s" } as const;
  expect(await desk.lookInto("1", { ...ref, provider: "codex" })).toMatchObject({
    ...{ items: [{ text: "build it" }, { text: "half is done" }], hasEarlier: false },
  });
  expect(load).toHaveBeenLastCalledWith("win", folder, "s", [null, "D:/x2"], undefined);
  await desk.lookInto("2", { ...ref, provider: "claude", place: "C--shop" });
  expect(load).toHaveBeenLastCalledWith("win", folder, "s", [null], "C--shop");
  expect(await desk.lookEarlier("2")).toEqual({ items: [], hasEarlier: false });
  desk.lookAway("2");
});

it("shows and hands over a chat of several agents as a whole, also while the next one was only chosen", async () => {
  const words: Record<string, string> = { a: "said to the first", b: "said to the second" };
  load.mockImplementation(async (...asked) => ({
    items: [{ id: `u:${asked[2]}`, type: "user", text: words[asked[2] as string] }],
  }));
  const before = [{ provider: "claude" as const, sessionId: "a" }];
  const chain = { before: [...before, { provider: "codex" as const, sessionId: "b", mark: "m" }] };
  const tab = { id: "t", projectId: "p", kind: "chat", title: "x", provider: "claude", sessionId: "a" } as const;
  store.state.tabs = [{ ...tab, ...chain, due: "unused" }];
  const look = { env: "win", folder, provider: "codex", sessionId: "b" } as const;
  const { items } = await desk.lookInto("1", look);
  expect(items.map(({ id }) => id)).toEqual(["u:a", "part:1", "u:b"]);
  // The same after the tab was closed.
  store.state.tabs = [];
  store.state.chains = [{ sessionId: "b", mark: "m", before }];
  expect((await desk.lookInto("2", look)).items).toEqual(items);
  await desk.handOver({ ...past("codex"), sessionId: "b" }, { projectId: "p", provider: "claude" }, {});
  expect(written()).toContain("said to the first");
  expect(written()).toContain("said to the second");
  expect(written()).not.toContain("could not be read");
  // The last part cannot be read, or is gone: the others are there, and nobody takes them for all of it.
  const [first] = items;
  for (const fail of [() => Promise.reject(new Error("Codex does not start")), () => Promise.resolve(null)]) {
    load.mockImplementation(async (_env, _path, id) => (id === "b" ? fail() : { items: [first] }));
    expect((await desk.lookInto("3", look)).items.map(({ id }) => id)).toEqual(["u:a", "part:1", "lost:1"]);
    rmSync(join(folder, "HANDOFF.md"), { force: true });
    await desk.handOver({ ...past("codex"), sessionId: "b" }, { projectId: "p", provider: "claude" }, {});
    expect(written()).toContain("said to the first");
    expect(written()).toContain("could not be read");
  }
  load.mockImplementation(async () => saved);
});

it("hands a conversation of Claude over to an account of Codex", async () => {
  const tab = await desk.handOver(past("claude"), { projectId: "p", provider: "codex", accountId: "x2" }, {});
  expect(tab).toMatchObject({ provider: "codex", accountId: "x2" });
  expect(written()).toContain("a conversation of the user with Claude");
  expect(tell).not.toHaveBeenCalled();
});

it("hands over a conversation of which only the summary is left, and tells what may be missing", async () => {
  saved = { items: [], summary: "All was planned.", problem: "one account could not be read" };
  await desk.handOver(past("claude"), toCodex, {});
  expect(written()).toContain("All was planned.");
  expect(tell).toHaveBeenCalledWith("one account could not be read");
});

it("leaves no file and no tab behind if there is nothing to hand over or the account is of another agent", async () => {
  await expect(
    desk.handOver(past("claude"), { projectId: "p", provider: "claude", accountId: "x" }, {}),
  ).rejects.toThrow();
  for (const nothing of [null, { items: [] }]) {
    saved = nothing;
    await expect(desk.handOver(past("claude"), toCodex, {})).rejects.toThrow("nothing to hand over");
  }
  expect(files()).toEqual([]);
  expect(store.state.tabs).toEqual([]);
});

it("lets the agent of the conversation write the file, for another project too", async () => {
  const other = mkdtempSync(join(tmpdir(), "ade-other-"));
  store.state.projects.push({ ...store.state.projects[0], id: "q", name: "q", path: other });
  askSaved.mockResolvedValueOnce({ text: "```markdown\n## Goal\n\nA shop.\n```", unfinished: true });
  const how = { focus: " the tests first ", writer: { accountId: "x2" } };
  const tab = await desk.handOver(past("codex"), { projectId: "q", provider: "claude" }, how);
  expect(tab).toMatchObject({ projectId: "q", provider: "claude", draft: expect.stringContaining("HANDOFF.md") });
  const text = readFileSync(join(other, "HANDOFF.md"), "utf8");
  rmSync(other, { recursive: true });
  expect(text).toMatch(/^# Handoff: The shop\n\nCodex has written this for you /);
  expect(text).toContain(`in the folder ${folder}.\n\n## What matters next\n\nthe tests first\n\n## Goal\n\nA shop.\n`);
  expect(text).not.toContain("```");
  const [agent, saved, question] = askSaved.mock.calls[0];
  expect([agent, saved]).toEqual(["codex", { env: "win", path: folder, profile: "D:/x2", sessionId: "s" }]);
  expect(question).toContain("the tests first");
  // The user learns that the end is missing, and nothing was read by the app itself.
  expect(tell).toHaveBeenCalledWith(expect.stringContaining("stopped before the end"));
  expect(load).not.toHaveBeenCalled();
  expect(files()).toEqual([]);
});

it("tells what has failed beside the answer of the agent", async () => {
  askSaved.mockImplementationOnce(async (_id, _saved, _question, _signal, tell) => {
    tell("not in the archive");
    return { text: "## Goal" };
  });
  await desk.handOver(past("claude"), toCodex, { writer: {} });
  expect(tell).toHaveBeenCalledWith("not in the archive");
});

it("leaves nothing behind if the agent fails or the user gives up", async () => {
  askSaved.mockRejectedValueOnce(new Error("the limit is reached"));
  await expect(desk.handOver(past("claude"), toCodex, { writer: {} })).rejects.toThrow("the limit is reached");
  await expect(desk.handOver(past("claude"), toCodex, { writer: { accountId: "x" } })).rejects.toThrow();
  askSaved.mockResolvedValueOnce({ text: " \n" });
  await expect(desk.handOver(past("claude"), toCodex, { writer: {} })).rejects.toThrow("has written nothing");
  askSaved.mockImplementationOnce(
    (_id, _saved, _question, signal) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
  );
  const writing = desk.handOver(past("claude"), toCodex, { writer: {} });
  const given = expect(writing).rejects.toThrow();
  await vi.waitFor(() => expect(askSaved).toHaveBeenCalledTimes(3));
  desk.stopHandOver("another");
  desk.stopHandOver("s");
  await given;
  // The app may read a long conversation when the user gives up.
  const reading = expect(desk.handOver(past("claude"), toCodex, {})).rejects.toThrow();
  desk.stopHandOver("s");
  await reading;
  expect(files()).toEqual([]);
  expect(store.state.tabs).toEqual([]);
});

it("hands over from a folder that is no project, and the agent writes only if the folder is still there", async () => {
  const other = mkdtempSync(join(tmpdir(), "ade-other-"));
  const stray = { ...past("claude"), projectId: undefined, folder: other };
  const tab = await desk.handOver(stray, toCodex, {});
  expect(tab).toMatchObject({ projectId: "p", provider: "codex" });
  expect(load).toHaveBeenCalledWith("win", other, "s", [null], undefined);
  expect(written()).toContain(`in the folder ${other}.`);
  askSaved.mockResolvedValueOnce({ text: "## Goal" });
  await desk.handOver(stray, toCodex, { writer: {} });
  expect(askSaved.mock.calls[0][1]).toEqual({ env: "win", path: other, profile: null, sessionId: "s" });
  rmSync(other, { recursive: true });
  await expect(desk.handOver(stray, toCodex, { writer: {} })).rejects.toThrow("not there any more");
  // The app does not need the folder.
  await desk.handOver(stray, toCodex, {});
  expect(files()).toHaveLength(3);
});

it("writes nothing for a project that is inactive", async () => {
  Object.assign(store.state.projects[0], { inactive: true });
  for (const how of [{}, { writer: {} }])
    await expect(desk.handOver(past("claude"), toCodex, how)).rejects.toThrow("inactive");
  expect(askSaved).not.toHaveBeenCalled();
  expect(files()).toEqual([]);
});

it("hands over the chosen copy of a conversation, or none", async () => {
  const chosen = { ...past("claude"), place: "D--shop" };
  await desk.handOver(chosen, toCodex, {});
  expect(load).toHaveBeenCalledWith("win", folder, "s", [null], "D--shop");
  check.mockRejectedValueOnce(new Error("several copies"));
  await expect(desk.handOver(chosen, toCodex, { writer: {} })).rejects.toThrow("several copies");
  expect(check).toHaveBeenCalledWith("win", "s", "D--shop", folder);
  expect(askSaved).not.toHaveBeenCalled();
  expect(files()).toEqual(["HANDOFF.md"]);
});
