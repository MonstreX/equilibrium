import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvents, AgentStart, ChatMessage, ChatProvider } from "../../src/main/chat/agent";
import { Chats } from "../../src/main/chat/chats";
import { chainOf, rememberChains } from "../../src/main/chat/reading";
import { Store } from "../../src/main/store";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem, ChatTab, ProviderId } from "../../src/shared/types";

vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab: async () => undefined }));

const root = mkdtempSync(join(tmpdir(), "ade-agents-"));
const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };

interface Agent {
  provider: ProviderId;
  start: AgentStart;
  events: AgentEvents;
  got: ChatMessage[];
}
let agents: Agent[];
/** What the agents have written down, by the number of the conversation. */
let files: Map<string, ChatItem[]>;
/** Conversations that cannot be read now. */
const failing = new Set<string>();
/** Those the agent goes on with, but cannot show. */
const hidden = new Set<string>();
/** The profiles the conversations were asked for under. */
const asked: ((string | null)[] | undefined)[] = [];
let store: Store;
let chats: Chats;
let tab: ChatTab;

const providerOf = (id: ProviderId): ChatProvider => ({
  ...{ name: id === "claude" ? "Claude" : "Codex", modes: [], sessions: {} as ChatProvider["sessions"] },
  start: (start, events) => {
    const one: Agent = { provider: id, start, events, got: [] };
    agents.push(one);
    return {
      send: (message) => void one.got.push(message),
      takeBack: async (ids) => ids.filter((wanted) => one.got.slice(1).some((message) => message.id === wanted)),
      close: () => undefined,
      ...{
        interrupt: vi.fn(),
        stopWork: vi.fn(),
        answer: vi.fn(),
        configure: vi.fn(),
        report: vi.fn(),
        aside: vi.fn(),
      },
    };
  },
  load: async (_env, _path, sessionId, profiles) => {
    asked.push(profiles);
    if (failing.has(sessionId)) throw new Error("It does not start");
    if (hidden.has(sessionId)) return { items: [], problem: "It cannot show this" };
    const items = files.get(sessionId);
    return items ? { items } : null;
  },
});

const newChats = () => new Chats(store, jobs, providerOf, () => undefined, events);
const now = () => agents[agents.length - 1];
const items = async () => (await chats.open("t")).items;
const words = async () =>
  (await items()).map((item) => {
    if (item.type === "agent") return `--- ${item.provider}`;
    return "text" in item ? item.text : item.type;
  });
const rests = () => vi.waitFor(() => expect(chats.states().t).toBe("idle"));
const to = (provider: ProviderId, name?: string) => chats.exchange("t", () => chats.handTo("t", { provider }, name));

/** The agent takes its last message, writes it down and answers. */
function answer(text: string): void {
  const { events: tell, start, got } = now();
  const message = got[got.length - 1];
  tell.taken(message.id);
  const said: ChatItem = { id: `a:${text}`, type: "text", text };
  tell.item(said);
  tell.info({ status: "idle" });
  const file = files.get(start.sessionId) ?? [];
  files.set(start.sessionId, [...file, { id: message.id, type: "user", text: message.text }, said]);
}
async function talk(text: string, reply: string): Promise<string> {
  await chats.send("t", { text, images: [] });
  answer(reply);
  return now().got.at(-1)?.text ?? "";
}

beforeEach(async () => {
  setLanguage("en");
  vi.clearAllMocks();
  agents = [];
  failing.clear();
  hidden.clear();
  files = new Map();
  store = new Store(root, () => undefined);
  store.state.projects = [
    {
      ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
      ...{ accounts: {}, commands: [], allowedSites: [] },
    },
  ];
  store.state.settings.newChats = { codex: { permissionMode: "readOnly", model: "small", effort: "high" } };
  tab = { id: "t", projectId: "p", kind: "chat", title: "Claude chat", provider: "claude" };
  store.state.tabs = [tab];
  chats = newChats();
  await chats.open("t");
  await rests();
});
afterEach(async () => {
  await chats.closeAll();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("lets another agent go on, which learns with the next message what was said", async () => {
  expect(await talk("fix the cart", "The cart is fixed.")).toBe("fix the cart");
  await to("codex", "Work");
  expect(tab).toMatchObject({ provider: "codex", permissionMode: "readOnly", due: "unused" });
  expect(tab).toMatchObject({ model: "small", effort: "high" });
  expect(await words()).toEqual(["fix the cart", "The cart is fixed.", "--- codex"]);
  const got = await talk("and the shop?", "The shop, too.");
  expect(got.startsWith("and the shop?\n")).toBe(true);
  expect(got).toContain("The cart is fixed.");
  // The words of the user are not told twice.
  expect(got.split("and the shop?")).toHaveLength(2);
  expect(tab.due).toBeUndefined();
  const shown = (await items()).at(-2);
  expect(shown).toMatchObject({ text: "and the shop?", mark: tab.mark });
  expect((shown as { handed: string }).handed).toContain("The cart is fixed.");
  // Only once.
  expect(await talk("thanks", "Yes.")).toBe("thanks");
});

it("tells the first agent only what it has missed when it comes back", async () => {
  await talk("one", "first answer");
  const { sessionId } = tab;
  await to("codex");
  await talk("two", "second answer");
  await to("claude");
  expect(now().start).toMatchObject({ sessionId, resume: true });
  const got = await talk("three", "third answer");
  expect(got).toContain("second answer");
  expect(got).not.toContain("first answer");
  expect(await words()).toEqual([
    ...["one", "first answer", "--- codex", "two", "second answer"],
    ...["--- claude", "three", "third answer"],
  ]);
});

it("shows the same chat after its tab was closed and after a start of the app", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  await to("claude");
  await talk("three", "third answer");
  const before = await words();
  await chats.closeAll();
  chats = newChats();
  expect(await words()).toEqual(before);
  await rests();
  // Closed, only the chain is kept, and it holds no texts.
  await chats.closeAll();
  rememberChains(store, [tab]);
  expect(JSON.stringify(store.state.chains)).not.toContain("answer");
  store.state.tabs = [
    { id: "t", projectId: "p", kind: "chat", title: "x", provider: "claude", sessionId: tab.sessionId },
  ];
  tab = store.tab("t") as ChatTab;
  Object.assign(tab, chainOf(store, tab.sessionId));
  chats = newChats();
  expect(await words()).toEqual(before);
});

it("sends a command alone, and the history with the message after it", async () => {
  await talk("one", "first answer");
  await to("codex");
  expect(await talk("/compact", "Done.")).toBe("/compact");
  expect(tab.due).toBe("begun");
  expect(await talk("two", "ok")).toContain("first answer");
  expect(tab.due).toBeUndefined();
});

it("brings the history again if the agent has failed before it could answer", async () => {
  await talk("one", "first answer");
  await to("codex");
  await chats.send("t", { text: "two", images: [] });
  const [first] = now().got;
  now().events.taken(first.id);
  now().events.item({ id: "e", type: "notice", level: "error", text: "no connection" });
  now().events.info({ status: "idle" });
  expect(tab.due).toBe("begun");
  const { mark } = tab;
  expect(await talk("again", "ok")).toContain("first answer");
  expect(tab).toMatchObject({ mark });
  expect(tab.due).toBeUndefined();
});

it("still owes the history after a restart if there are only tasks and no answer", async () => {
  await talk("one", "first answer");
  await to("codex");
  await chats.send("t", { text: "two", images: [] });
  const [{ id, text }] = now().got;
  now().events.taken(id);
  files.set(now().start.sessionId, [{ id, type: "user", text }]);
  tab.tasks = [{ id: "x", text: "write tests", doing: "writing", status: "pending" }];
  await chats.closeAll();
  chats = newChats();
  await chats.open("t");
  await rests();
  expect(tab.due).toBe("begun");
  expect(await talk("again", "ok")).toContain("first answer");
});

it("gives the queue to the next agent, and the history only to the first message of it", async () => {
  await talk("one", "first answer");
  for (const text of ["two", "three", "four"]) await chats.send("t", { text, images: [] });
  now().events.taken(now().got[1].id);
  await to("codex");
  const got = now().got.map(({ text }) => text);
  expect(got).toHaveLength(2);
  expect(got[0]).toMatch(/^three\n/);
  expect(got[0]).toContain("first answer");
  expect(got[1]).toBe("four");
  // The user thinks better of it before anything was taken: the queue goes on, and nothing of that agent stays.
  await to("claude");
  // The one it was about to begin with is in the text field again, as with a change of the account.
  expect(tab.draft).toBe("three");
  expect(now().got.map(({ text }) => text)).toEqual(["four"]);
  expect([tab.before, tab.due]).toEqual([undefined, undefined]);
  expect(await words()).toEqual(["one", "first answer", "two", "four"]);
  expect((await items()).some((item) => item.type === "user" && item.handed)).toBe(false);
});

it("leaves nothing of an agent that has not taken its command either", async () => {
  await talk("one", "first answer");
  await to("codex");
  await chats.send("t", { text: "/init", images: [] });
  expect(tab.due).toBe("unused");
  await to("claude");
  expect(tab.before).toBeUndefined();
  expect(await words()).not.toContain("--- codex");
});

it("tells an agent all of it if it had only got a command when it was here", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("/compact", "Done.");
  await to("claude");
  await talk("two", "second answer");
  await to("codex");
  const got = await talk("three", "ok");
  expect(got).toContain("first answer");
  expect(got).toContain("second answer");
});

it("shows a command to an agent that has come back in its place, also after a restart", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  await to("claude");
  await talk("/review", "All is well.");
  const before = await words();
  expect(before.slice(-3)).toEqual(["--- claude", "/review", "All is well."]);
  await chats.closeAll();
  chats = newChats();
  expect(await words()).toEqual(before);
  await rests();
  await talk("three", "third answer");
  const later = await words();
  await chats.closeAll();
  chats = newChats();
  expect(await words()).toEqual(later);
});

it("reads the parts under all accounts, and takes what only the agent itself still knows", async () => {
  store.state.accounts = [{ id: "cx", provider: "codex", env: "win", name: "Work", dir: "work" }];
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  await chats.closeAll();
  asked.length = 0;
  chats = newChats();
  await chats.open("t");
  await rests();
  expect(asked).toContainEqual([null, "work"]);
  now().events.item({ id: "a:newer", type: "text", text: "from the other account" }, true);
  expect((await words()).at(-1)).toBe("from the other account");
});

it("begins anew with all of the history if the conversation of the agent is gone", async () => {
  await talk("one", "first answer");
  const { sessionId } = tab;
  await to("codex");
  await talk("two", "second answer");
  files.delete(sessionId ?? "");
  await to("claude");
  await rests();
  expect(now().start.resume).toBe(false);
  expect(now().start.sessionId).not.toBe(sessionId);
  expect((await words()).at(-1)).toBe("--- claude");
  expect((await words()).at(-2)).toContain("begins");
  const got = await talk("three", "third answer");
  expect(got).toContain("you were not there");
  expect(got).toContain("second answer");
  await chats.closeAll();
  chats = newChats();
  const later = await words();
  expect(later[0]).toContain("The part of this chat with Claude");
  expect(later.slice(1)).toEqual(["--- codex", "two", "second answer", "--- claude", "three", "third answer"]);
  await rests();
  expect(now().start.resume).toBe(true);
});

it("opens the chat also if the part of the present agent cannot be read, and anybody can go on", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  const lost = tab.sessionId ?? "";
  failing.add(lost);
  await chats.closeAll();
  chats = newChats();
  const shown = await words();
  expect(shown.slice(0, 2)).toEqual(["one", "first answer"]);
  expect(shown).toContainEqual(
    expect.stringContaining("The part of this chat with Codex cannot be shown. It does not"),
  );
  await vi.waitFor(() => expect(chats.states().t).toBe("error"));
  // Another agent can go on.
  await to("claude");
  await rests();
  expect(await talk("three", "third answer")).toContain("three");
  // And so can this one, as soon as it is there again.
  await expect(to("codex")).rejects.toThrow("does not start");
  failing.clear();
  await chats.restart("t");
  await rests();
  expect(now().start).toMatchObject({ sessionId: lost, resume: true });
  expect(await talk("four", "fourth answer")).toContain("third answer");
});

it("shows the present part as soon as its agent works again", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  const before = await words();
  failing.add(tab.sessionId ?? "");
  await chats.closeAll();
  chats = newChats();
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("error"));
  failing.clear();
  await chats.restart("t");
  await rests();
  expect(await words()).toEqual(before);
  expect(now().start.resume).toBe(true);
});

it("keeps what was said with an agent that cannot show its part, and tells the next one that it is missing", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  hidden.add(tab.sessionId ?? "");
  await chats.closeAll();
  chats = newChats();
  await chats.open("t");
  await rests();
  await talk("live question", "live answer");
  const before = await words();
  await to("claude");
  await to("codex");
  await rests();
  expect(await words()).toEqual(before);
  await to("claude");
  const got = await talk("three", "ok");
  expect(got).toContain("live answer");
  expect(got).toContain("could not be read");
});

it("names only the others to an agent that had got no more than a command", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("/compact", "Done.");
  await to("claude");
  await talk("two", "second answer");
  await to("codex");
  expect(await talk("three", "ok")).toContain("before, with Claude; you were not there");
});

it("keeps a conversation that cannot be shown as a part", async () => {
  await chats.closeAll();
  Object.assign(tab, { sessionId: "unseen" });
  files.set("unseen", []);
  chats = newChats();
  await chats.open("t");
  await rests();
  await to("codex");
  expect(tab.before).toMatchObject([{ provider: "claude", sessionId: "unseen" }]);
});

it("simply becomes a chat with the other agent as long as nothing was said", async () => {
  await to("codex");
  expect(tab).toMatchObject({ provider: "codex", title: "Codex chat" });
  expect([tab.before, tab.due]).toEqual([undefined, undefined]);
  expect(await words()).toEqual([]);
  expect(await talk("hello", "hi")).toBe("hello");
});

it("begins a new chain after the conversation was cleared, and the old one is kept", async () => {
  await talk("one", "first answer");
  await to("codex");
  await talk("two", "second answer");
  const { sessionId } = tab;
  now().events.reset();
  expect(tab.before).toBeUndefined();
  expect(store.state.chains).toMatchObject([{ sessionId, before: [{ provider: "claude" }] }]);
});

it("stays within 60 000 letters, however long the chat was", async () => {
  await talk("one", "first answer");
  for (let index = 0; index < 30; index++)
    now().events.item({ id: `long:${index}`, type: "text", text: "x".repeat(7000) });
  await to("codex");
  const got = await talk("two", "ok");
  expect(got.length).toBeGreaterThan(40_000);
  expect((await items()).flatMap((item) => (item.type === "user" && item.handed) || [])[0].length).toBeLessThan(60_001);
});
