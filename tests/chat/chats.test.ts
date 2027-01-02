import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvents, AgentStart, ChatAgent, ChatOptions, ChatProvider } from "../../src/main/chat/agent";
import { Chats } from "../../src/main/chat/chats";
import { Store } from "../../src/main/store";
import type { Account, ChatItem, ChatReport, ChatTab } from "../../src/shared/types";

const stopTab = vi.hoisted(() => vi.fn(async (_jobs: unknown, _tabId: string): Promise<void> => undefined));
vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab }));

const REPORT: ChatReport = { limits: [], models: [], servers: [], problems: [] };
const agent = {
  send: vi.fn(),
  interrupt: vi.fn(async () => undefined),
  ...{ answer: vi.fn(), stopWork: vi.fn() },
  configure: vi.fn(async (options: ChatOptions) => options),
  report: vi.fn(async () => REPORT),
  aside: vi.fn(async () => ({ text: "" })),
  close: vi.fn(),
};
const provider = {
  name: "Claude",
  modes: ["default", "plan", "auto"],
  start: vi.fn<ChatProvider["start"]>(() => agent),
  sessions: {} as ChatProvider["sessions"],
  load: vi.fn<ChatProvider["load"]>(async () => null),
};
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };
const jobs = { ready: vi.fn(async (): Promise<void> => undefined), add: vi.fn(), stop: async () => undefined };
const TEXT = { text: "hello\nmore", images: [] };
const ACCOUNT: Account = { id: "a", provider: "claude", env: "win", name: "acc2", dir: "C:\\acc2" };

let root: string;
let store: Store;
let chats: Chats;
let tab: ChatTab;
let account: Account;

/** What the chats have given to the agent and what they listen to. */
const started = () => provider.start.mock.lastCall as [AgentStart, AgentEvents];
const open = async () => {
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
};
const items = async () => (await chats.open("t")).items;

beforeEach(() => {
  vi.clearAllMocks();
  provider.load.mockResolvedValue(null);
  provider.start.mockImplementation(() => ({ ...agent }));
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  tab = { id: "t", projectId: "p", kind: "chat", title: "Claude chat", provider: "claude" };
  store.state.tabs.push(tab);
  account = ACCOUNT;
  chats = new Chats(
    store,
    jobs,
    () => provider,
    () => account,
    events,
  );
});
afterEach(async () => {
  await chats.closeAll();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

describe("Chats", () => {
  it("starts a new conversation under the profile of the project and keeps its number", async () => {
    await open();
    const [start] = started();
    expect(start).toMatchObject({ profile: "C:\\acc2", resume: false, vars: { ADE_TAB: "t" } });
    expect(tab.sessionId).toBe(start.sessionId);
  });

  it("tells the reason of the agent if a conversation cannot be loaded", async () => {
    tab.sessionId = "old";
    provider.load.mockRejectedValueOnce(new Error("Codex is not there"));
    await expect(chats.open("t")).rejects.toThrow(/^Codex is not there$/);
  });

  it("goes on with a saved conversation and reads it only once", async () => {
    tab.sessionId = "old";
    const saved: ChatItem[] = [{ id: "1", type: "user", text: "before" }];
    provider.load.mockResolvedValue({ items: saved });
    await open();
    expect(await items()).toEqual(saved);
    expect(started()[0]).toMatchObject({ sessionId: "old", resume: true });
    expect(provider.load).toHaveBeenCalledTimes(1);
  });

  it("names the tab after the first message, but not a tab the user has named", async () => {
    await open();
    await chats.send("t", TEXT);
    expect(tab.title).toBe("hello");
    await chats.send("t", { text: "second", images: [] });
    expect(tab.title).toBe("hello");
  });

  it("says in the conversation since when it goes on under another account", async () => {
    const accounts = async () => (await items()).filter(({ type }) => type === "account");
    await open();
    account = { ...ACCOUNT, id: "b", name: "work" };
    // Only the app has said something yet, so there is nothing to divide.
    started()[1].item({ id: "failed", type: "notice", level: "error", text: "no" });
    await chats.restart("t");
    expect(await accounts()).toEqual([]);
    started()[1].item({ id: "answer", type: "text", text: "hello" });
    const { sessionId } = tab;
    await chats.restart("t");
    expect(await accounts()).toEqual([]);
    account = ACCOUNT;
    await chats.restart("t");
    const at = expect.closeTo(Date.now(), -4);
    expect(await accounts()).toEqual([{ id: expect.any(String), type: "account", from: "work", to: "acc2", at }]);
    expect(tab.sessionId).toBe(sessionId);
  });

  it("asks a running agent for its report", async () => {
    await open();
    expect(await chats.report("t")).toBe(REPORT);
    const [, tell] = started();
    tell.ended("crash");
    expect(await chats.report("t")).toBeNull();
  });

  it("keeps a message in the queue until the agent takes it", async () => {
    await open();
    await chats.send("t", TEXT);
    await chats.send("t", { text: "next", images: [] });
    const queued = (await items()).at(-1);
    expect(queued).toMatchObject({ text: "next", queued: true });
    const [, tell] = started();
    tell.item({ id: "a", type: "text", text: "answer" });
    expect((await items()).map((item) => "text" in item && item.text)).toEqual(["hello\nmore", "answer", "next"]);
    tell.taken(queued?.id ?? "");
    expect((await items()).at(-1)).toMatchObject({ text: "next", queued: false });
  });

  it("gives back the messages the agent has not taken before its end", async () => {
    await open();
    await chats.send("t", TEXT);
    const image = { mediaType: "image/png" as const, base64: "AAAA" };
    for (const text of ["one", "two"]) await chats.send("t", { text, images: [image] });
    chats.saveDraft("t", "typed");
    const [first, one] = tab.waiting ?? [];
    expect(tab.waiting?.map(({ text }) => text)).toEqual(["hello\nmore", "one", "two"]);
    started()[1].taken(first.id);
    started()[1].taken(one.id);
    expect(tab.waiting?.map(({ text }) => text)).toEqual(["two"]);

    // As a change of the account does.
    await chats.restart("t");
    expect(tab).toMatchObject({ draft: "two\n\ntyped" });
    expect(tab.waiting).toBeUndefined();
    expect(events.returned.mock.calls).toEqual([["t", { text: "two", images: [image] }]]);
    expect((await items()).map((item) => "text" in item && item.text)).toEqual(["hello\nmore", "one"]);
    expect(events.reset).toHaveBeenLastCalledWith("t", await items(), false);
  });

  it("gives back the messages a failure of the app has left in the queue", async () => {
    tab.waiting = [{ id: "1", text: "lost?" }];
    await open();
    expect(tab.draft).toBe("lost?");
    expect(tab.waiting).toBeUndefined();
    expect(events.returned).not.toHaveBeenCalled();
  });

  it("keeps the queue when the agent begins a new conversation", async () => {
    await open();
    await chats.send("t", TEXT);
    await chats.send("t", { text: "next", images: [] });
    started()[1].reset();
    expect(await items()).toMatchObject([{ text: "next", queued: true }]);
  });

  it("does not mind the draft of a tab that was closed a moment ago", () => {
    expect(() => chats.saveDraft("closed", "text")).not.toThrow();
    chats.saveDraft("t", "text");
    expect(tab.draft).toBe("text");
    chats.saveDraft("t", "");
    expect(tab.draft).toBeUndefined();
  });

  it("gives back also the first message if the agent ends before it takes it", async () => {
    await open();
    await chats.send("t", TEXT);
    expect(await items()).toMatchObject([{ text: TEXT.text, queued: false }]);
    started()[1].ended("could not start");
    expect(tab.draft).toBe(TEXT.text);
    expect(events.returned.mock.calls).toEqual([["t", TEXT]]);
    expect(await items()).toMatchObject([{ type: "notice", text: "could not start" }]);
  });

  it("does not give back a message that was answered, also if the agent has not confirmed it", async () => {
    await open();
    await chats.send("t", TEXT);
    await chats.send("t", { text: "next", images: [] });
    started()[1].info({ status: "idle" });
    expect(tab.waiting?.map(({ text }) => text)).toEqual(["next"]);
  });

  it("knows from the saved conversation which messages the agent had before a failure", async () => {
    tab.sessionId = "old";
    tab.waiting = [
      { id: "1", text: "question" },
      { id: "2", text: "lost" },
    ];
    const saved: ChatItem[] = [
      { id: "1", type: "user", text: "question" },
      { id: "a", type: "text", text: "answer" },
    ];
    provider.load.mockResolvedValue({ items: saved });
    await open();
    expect(await items()).toEqual(saved);
    expect(tab).toMatchObject({ draft: "lost", waiting: undefined });
  });

  it("does not take a message sent between two turns for an answered one", async () => {
    await open();
    await chats.send("t", TEXT);
    await chats.send("t", { text: "second", images: [] });
    const [, tell] = started();
    tell.info({ status: "idle" });
    await chats.send("t", { text: "third", images: [] });
    expect((await items()).at(-1)).toMatchObject({ text: "third", queued: true });
    tell.taken(tab.waiting?.[0].id ?? "");
    tell.info({ status: "idle" });
    expect(tab.waiting?.map(({ text }) => text)).toEqual(["third"]);
    tell.ended("crash");
    expect(tab.draft).toBe("third");
  });

  it("shows and saves a message at once, and starts the agent with what was chosen meanwhile", async () => {
    tab.permissionMode = "bypassPermissions";
    let ready: () => void = vi.fn();
    jobs.ready.mockImplementationOnce(() => new Promise<void>((resolve) => (ready = resolve)));
    await chats.open("t");
    const sent = chats.send("t", TEXT);
    await vi.waitFor(() => expect(tab.waiting).toMatchObject([{ text: TEXT.text }]));
    expect(await items()).toMatchObject([{ text: TEXT.text, queued: true }]);
    await chats.configure("t", { permissionMode: "default" });
    expect(provider.start).not.toHaveBeenCalled();
    ready();
    await sent;
    expect(started()[0].options).toMatchObject({ permissionMode: "default" });
    expect(agent.send.mock.calls).toMatchObject([[{ text: TEXT.text }, true]]);
    expect(await items()).toMatchObject([{ text: TEXT.text, queued: false }]);
  });

  it("lets a message go into the answer, or wait if the user wants it so", async () => {
    await chats.open("t");
    await chats.send("t", TEXT);
    await chats.send("t", { ...TEXT, text: "more" });
    await chats.send("t", { ...TEXT, text: "/compact" });
    store.state.settings.duringWork = "queue";
    await chats.send("t", { ...TEXT, text: "last" });
    expect(agent.send.mock.calls.map(([, joins]) => joins)).toEqual([true, true, false, false]);
    // A command is taken only after the answer, whatever the setting says.
    expect((await items()).slice(1)).toMatchObject([{ joins: true }, { joins: false }, { joins: false }]);
  });

  describe("a message that waits for the end of the answer", () => {
    const takeBack = vi.fn(async (ids: string[]) => ids);
    const waiting = async () => {
      provider.start.mockImplementation(() => ({ ...agent, takeBack }));
      store.state.settings.duringWork = "queue";
      await chats.open("t");
      await chats.send("t", TEXT);
      await chats.send("t", { ...TEXT, text: "more" });
      const item = (await items()).at(-1);
      expect(item).toMatchObject({ text: "more", queued: true, joins: false });
      return item?.id ?? "";
    };

    it("goes into it by the word of the user", async () => {
      const id = await waiting();
      await chats.sendNow("t", id);
      expect(takeBack.mock.calls).toEqual([[[id]]]);
      const [message, joins] = agent.send.mock.lastCall ?? [];
      expect([message.text, joins]).toEqual(["more", true]);
      // The agent leaves out a number it has seen.
      expect(message.id).not.toBe(id);
      expect(await items()).toMatchObject([{ text: TEXT.text }, { id: message.id, queued: true, joins: true }]);
      expect(tab.waiting).toMatchObject([{ text: TEXT.text }, { id: message.id, text: "more" }]);
    });

    it("says so again if it does not go into the answer after all", async () => {
      const id = await waiting();
      await chats.sendNow("t", id);
      const last = async () => (await items()).at(-1);
      const own = (await last())?.id ?? "";
      started()[1].waits?.(own);
      expect(await last()).toMatchObject({ id: own, queued: true, joins: false });
      await chats.sendNow("t", own);
      expect(await last()).toMatchObject({ queued: true, joins: true });
      // Another one is to go on after this answer.
      tab.switchTo = { provider: tab.provider } as ChatTab["switchTo"];
      await chats.hold("t");
      expect(await last()).toMatchObject({ text: "more", queued: true, joins: false });
    });

    it("goes back to the field when the user wants to change it", async () => {
      const id = await waiting();
      await chats.takeBack("t", id);
      expect(takeBack.mock.calls).toEqual([[[id]]]);
      expect(agent.send).toHaveBeenCalledTimes(2);
      expect((await items()).map((item) => item.type === "user" && item.text)).toEqual([TEXT.text]);
      expect(tab.waiting).toMatchObject([{ text: TEXT.text }]);
      expect(tab.draft).toBe("more");
    });

    it("stays with the agent if that has just begun with it, and goes back if it waits for the next one", async () => {
      const id = await waiting();
      takeBack.mockResolvedValueOnce([]);
      await chats.takeBack("t", id);
      expect((await items()).at(-1)).toMatchObject({ id, text: "more" });
      expect(tab.draft ?? "").toBe("");
      tab.switchTo = { provider: tab.provider } as ChatTab["switchTo"];
      await chats.hold("t");
      await chats.takeBack("t", id);
      expect((await items()).some((item) => item.id === id)).toBe(false);
      expect(tab.draft).toBe("more");
    });

    it("goes back at once while the agent is still starting, and is not sent", async () => {
      let ready: () => void = vi.fn();
      jobs.ready.mockImplementation(() => new Promise<void>((resolve) => (ready = resolve)));
      await chats.open("t");
      const sent = chats.send("t", TEXT);
      await vi.waitFor(async () => expect(await items()).toHaveLength(1));
      await chats.takeBack("t", (await items())[0].id);
      expect(tab.draft).toBe(TEXT.text);
      expect(tab.waiting ?? []).toEqual([]);
      jobs.ready.mockImplementation(async () => undefined);
      ready();
      await sent;
      expect(await items()).toEqual([]);
      expect(agent.send).not.toHaveBeenCalled();
    });

    it("goes back only once if the agent then cannot be started", async () => {
      let fail: (error: Error) => void = vi.fn();
      await chats.open("t");
      await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
      started()[1].ended();
      jobs.ready.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
      const sent = chats.send("t", TEXT);
      await vi.waitFor(async () => expect(await items()).toHaveLength(1));
      await chats.takeBack("t", (await items())[0].id);
      fail(new Error("no helper"));
      // Otherwise the window would put it into the field once more.
      await expect(sent).resolves.toBeUndefined();
      expect(tab.draft).toBe(TEXT.text);
    });

    it("is not sent twice if the agent has just begun with it", async () => {
      const id = await waiting();
      takeBack.mockResolvedValueOnce([]);
      await chats.sendNow("t", id);
      expect(agent.send).toHaveBeenCalledTimes(2);
      expect((await items()).at(-1)).toMatchObject({ id, text: "more" });
    });
  });

  it("keeps what an agent tells of its choices, for the settings", async () => {
    await chats.open("t");
    await chats.send("t", TEXT);
    const models = [{ id: "m", name: "M", efforts: ["low"] }];
    started()[1].info({ status: "idle" });
    expect(store.state.agentChoices).toEqual({});
    started()[1].info({ models, efforts: ["low"] });
    expect(store.state.agentChoices).toMatchObject({ [tab.provider]: { models, efforts: ["low"] } });
  });

  it("leaves a message to the window if no agent can be started", async () => {
    provider.start.mockImplementation(() => {
      throw new Error("Claude Code not found.");
    });
    await chats.open("t");
    await expect(chats.send("t", TEXT)).rejects.toThrow("not found");
    expect(tab.waiting ?? []).toEqual([]);
    expect((await items()).filter(({ type }) => type === "user")).toEqual([]);
    expect(events.returned).not.toHaveBeenCalled();
  });

  it("does not name a mode before the agent has told it", async () => {
    await open();
    const mode = async () => (await chats.open("t")).info.permissionMode;
    expect(started()[0].options.permissionMode).toBeUndefined();
    expect(await mode()).toBe("");
    started()[1].info({ permissionMode: "auto" });
    expect(await mode()).toBe("auto");
    // The user can choose the mode that asks, though the app has never named another one.
    await chats.configure("t", { permissionMode: "default" });
    expect(agent.configure).toHaveBeenLastCalledWith({ permissionMode: "default" });
    expect(tab.permissionMode).toBe("default");
  });

  it("gives a message sent during a restart to the new agent, and starts no other one", async () => {
    await open();
    const running = new Set<object>();
    const sent = new Map<object, string[]>();
    provider.start.mockImplementation(() => {
      const own: string[] = [];
      const one: ChatAgent = { ...agent, send: ({ text }) => own.push(text) };
      running.add(one);
      sent.set(one, own);
      return one;
    });
    stopTab.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      running.clear();
    });
    await Promise.all([chats.restart("t"), chats.restart("t"), chats.send("t", TEXT)]);
    stopTab.mockImplementation(async () => undefined);
    expect(provider.start).toHaveBeenCalledTimes(2);
    expect([...running].map((one) => sent.get(one))).toEqual([["hello\nmore"]]);
  });

  it("keeps a message sent while the chat is being closed, and closes it only once", async () => {
    await open();
    let end: () => void = vi.fn();
    stopTab.mockImplementationOnce(() => new Promise<void>((resolve) => (end = resolve)));
    const closed = chats.close("t");
    let again = false;
    const second = chats.close("t").then(() => (again = true));
    await chats.send("t", TEXT);
    expect(tab.draft).toBe(TEXT.text);
    expect(again).toBe(false);
    await vi.waitFor(() => expect(stopTab).toHaveBeenCalled());
    end();
    await Promise.all([closed, second]);
    await expect(chats.open("t")).rejects.toThrow("is closed");
    expect(provider.start).toHaveBeenCalledTimes(1);
  });

  it("shows and keeps the mode that is in force, not the one that was asked for", async () => {
    await open();
    agent.configure.mockResolvedValueOnce({ permissionMode: "default" });
    await chats.configure("t", { permissionMode: "auto" });
    expect(tab.permissionMode).toBe("default");
    expect((await chats.open("t")).info.permissionMode).toBe("default");
  });

  it("keeps a mode the agent has changed, but not the one it begins with", async () => {
    await open();
    const [, tell] = started();
    tell.info({ permissionMode: "acceptEdits" });
    expect(tab.permissionMode).toBeUndefined();
    tell.info({ permissionMode: "plan" });
    expect(tab.permissionMode).toBe("plan");
    tell.info({ permissionMode: "default" });
    expect(tab.permissionMode).toBe("default");
    // The next agent begins with this mode and may speak of other things first.
    await chats.restart("t");
    started()[1].info({ contextPercent: 1 });
    expect(tab.permissionMode).toBe("default");
  });

  it("tells the limits together with the account the agent was started under", async () => {
    await open();
    started()[1].limits({ fiveHour: { usedPercent: 1, resetsAt: null } });
    expect(events.limits.mock.calls).toEqual([[ACCOUNT, { fiveHour: { usedPercent: 1, resetsAt: null } }]]);
  });

  it("reports an answer nobody waits for", async () => {
    await open();
    await expect(chats.answer("t", "gone", { kind: "allow" })).rejects.toThrow("no longer waiting");
  });

  it("shows a crash and starts the agent again with the next message", async () => {
    await open();
    started()[1].ended("it broke");
    expect(chats.states().t).toBe("error");
    expect((await items()).at(-1)).toMatchObject({ type: "notice", level: "error", text: "it broke" });
    await chats.send("t", TEXT);
    expect(provider.start).toHaveBeenCalledTimes(2);
    expect(chats.states().t).toBe("working");
  });

  it("does not take the end of the old agent for the end of the new one", async () => {
    await open();
    const [, old] = started();
    await chats.restart("t");
    old.info({ status: "working" });
    old.ended("too late");
    expect(chats.states().t).toBe("idle");
  });

  it("asks again whether the conversation is saved after it has started anew", async () => {
    tab.sessionId = "old";
    provider.load.mockResolvedValue({ items: [] });
    await open();
    const [, tell] = started();
    tell.reset();
    tell.info({ sessionId: "new" });
    expect(tab.sessionId).toBe("new");
    provider.load.mockResolvedValue(null);
    await chats.restart("t");
    expect(started()[0]).toMatchObject({ sessionId: "new", resume: false });
  });

  it("shows why the agent has not started", async () => {
    provider.start.mockImplementation(() => {
      throw new Error("Claude Code not found.");
    });
    await chats.open("t");
    await vi.waitFor(() => expect(chats.states().t).toBe("error"));
    expect(await items()).toMatchObject([{ type: "notice", level: "error", text: "Claude Code not found." }]);
  });

  it("remembers the options in the tab", async () => {
    await open();
    await chats.configure("t", { model: "opus", permissionMode: "plan" });
    expect(tab).toMatchObject({ model: "opus", permissionMode: "plan" });
    // The agent itself finds the short name for the full one, see `claude-models.test.ts`.
    started()[1].info({ model: "opus" });
    expect((await chats.open("t")).info.model).toBe("opus");
  });

  it("tells a start from an agent that has ended", async () => {
    let ready: () => void = vi.fn();
    jobs.ready.mockImplementationOnce(() => new Promise<void>((resolve) => (ready = resolve)));
    const status = async () => (await chats.open("t")).info.status;
    expect(await status()).toBe("starting");
    ready();
    await open();
    expect(await status()).toBe("idle");
    // Also a start that fails after a switch of the account comes to an end.
    jobs.ready.mockRejectedValueOnce(new Error("no helper"));
    await expect(chats.restart("t")).rejects.toThrow("no helper");
    expect(await status()).toBe("error");
  });

  it("gives the window the items in the order they have here", async () => {
    await open();
    await chats.send("t", TEXT);
    await vi.waitFor(() => expect(events.item).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 60));
    events.item.mockClear();
    const [, tell] = started();
    await chats.send("t", { text: "two", images: [] });
    tell.item({ id: "x", type: "text", text: "answer" });
    tell.taken(tab.waiting?.at(-1)?.id ?? "");
    await vi.waitFor(() => expect(events.item).toHaveBeenCalledTimes(2));
    expect(events.item.mock.calls.map(([, item]) => item.text)).toEqual(["answer", "two"]);

    // An item that changes once more before the window has seen it keeps its place.
    events.item.mockClear();
    tell.item({ id: "a", type: "text", text: "half" });
    tell.item({ id: "b", type: "text", text: "next" });
    tell.item({ id: "a", type: "text", text: "whole" });
    await vi.waitFor(() => expect(events.item).toHaveBeenCalledTimes(2));
    expect(events.item.mock.calls.map(([, item]) => item.text)).toEqual(["whole", "next"]);
  });

  it("shows a history that is found only when the agent starts", async () => {
    tab.sessionId = "old";
    const saved: ChatItem[] = [{ id: "1", type: "user", text: "before" }];
    provider.load.mockResolvedValueOnce(null).mockResolvedValueOnce({ items: saved });
    await open();
    expect(started()[0]).toMatchObject({ resume: true });
    expect(await items()).toEqual(saved);
    expect(events.reset).toHaveBeenLastCalledWith("t", saved, false);
  });

  it("starts no agent any more once the app ends", async () => {
    await open();
    await chats.closeAll();
    await expect(chats.open("t")).rejects.toThrow("is closing");
    expect(provider.start).toHaveBeenCalledTimes(1);
  });

  it("tells whether the agent has acted, or only started", async () => {
    const told = () => events.state.mock.calls.map(([, state, acted]) => [state, acted]);
    await open();
    expect(told()).toEqual([["idle", false]]);
    await chats.send("t", TEXT);
    started()[1].info({ status: "attention" });
    started()[1].info({ status: "idle" });
    const turn = [
      ["working", false],
      ["attention", true],
      ["idle", true],
    ];
    expect(told().slice(1)).toEqual(turn);
  });

  it("does not take the pause before the next message in the queue for the end of the work", async () => {
    await open();
    await chats.send("t", TEXT);
    await chats.send("t", { text: "second", images: [] });
    const [, tell] = started();
    events.state.mockClear();
    tell.info({ status: "idle" });
    tell.info({ status: "working" });
    tell.taken(tab.waiting?.[0].id ?? "");
    tell.info({ status: "idle" });
    expect(events.state.mock.calls.map(([, state, acted]) => [state, acted])).toEqual([
      ["idle", false],
      ["working", false],
      ["idle", true],
    ]);
  });

  it("forgets a closed chat", async () => {
    await open();
    await chats.close("t");
    expect(agent.close).toHaveBeenCalled();
    expect(chats.states()).toEqual({});
  });
});
