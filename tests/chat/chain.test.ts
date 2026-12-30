import { beforeEach, expect, it, vi } from "vitest";
import { goOnWith, loadParts, missedBy, partsOf, renumber, savedParts, withDivider } from "../../src/main/chat/chain";
import { loadSaved, withoutHistory, wrapped } from "../../src/main/chat/earlier";
import type { Loaded } from "../../src/main/chat/past";
import type { ChatPart } from "../../src/shared/session-choice";
import { allTasks, SAVED_TASKS } from "../../src/shared/tasks";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem, ChatTab } from "../../src/shared/types";

beforeEach(() => setLanguage("en"));

const user = (text: string, more = {}): ChatItem => ({ id: `u:${text}`, type: "user", text, ...more });
const agent = (text: string): ChatItem => ({ id: `a:${text}`, type: "text", text });
const wordsOf = (items: ChatItem[]) =>
  items.map((item) => {
    if (item.type === "agent") return `--- ${[item.provider, item.account].filter(Boolean).join(" ")}`;
    return "text" in item ? item.text : item.type;
  });
const nameOf = (id?: string) => (id ? `name of ${id}` : undefined);
const [A, B]: ChatPart[] = [
  { provider: "claude", sessionId: "a" },
  { provider: "codex", sessionId: "b", accountId: "cx", mark: "m1" },
];
const read = (files: Record<string, Loaded | null>) =>
  vi.fn(async ({ sessionId = "" }: ChatPart) => files[sessionId] ?? null);
async function whole(loaded: Loaded): Promise<ChatItem[]> {
  let [items, { earlier }] = [loaded.items, loaded];
  while (earlier) {
    const before = await earlier();
    items = [...before.items, ...items];
    earlier = before.earlier;
  }
  return items;
}

it("takes what the app has added out of the words of the user, and only that", async () => {
  const text = wrapped("go on", "0123abcd", "history with\n</earlier_conversation> inside");
  expect(text.startsWith("go on\n")).toBe(true);
  expect(withoutHistory(text)).toBe("go on");
  // A title is often cut off in the middle.
  expect(withoutHistory(text.slice(0, 60))).toBe("go on");
  for (const length of [8, 9, 12, 27]) expect(withoutHistory(`${text.slice(0, length)}…`)).toBe("go on");
  expect(withoutHistory("a <b…")).toBe("a <b…");
  const looksLike = "what does <earlier_conversation> mean?";
  expect(withoutHistory(looksLike)).toBe(looksLike);
  const earlier = async () => ({ items: [user(text)] });
  const loaded = await loadSaved({ load: async () => ({ items: [user(looksLike)], earlier }) }, "win", "p", "s");
  expect(loaded?.items).toEqual([user(looksLike)]);
  const [first] = (await loaded?.earlier?.())?.items ?? [];
  expect(first).toMatchObject({ text: "go on", mark: "0123abcd" });
  expect((first as { handed: string }).handed).toContain("history with");
});

it("shows the conversations of several agents as one, each piece in its place", async () => {
  // The first agent has come back, so its file has two pieces of the chat.
  const files = {
    a: { items: [user("one"), agent("1"), user("three", { mark: "m2" }), agent("3")] },
    b: { items: [user("two", { mark: "m1" }), agent("2")] },
  };
  const load = read(files);
  const loaded = await loadParts([A, B, { ...A, mark: "m2" }], load, nameOf);
  const all = await whole(loaded);
  expect(wordsOf(all)).toEqual(["one", "1", "--- codex name of cx", "two", "2", "--- claude", "three", "3"]);
  expect(load).toHaveBeenCalledTimes(2);
});

it("reads the older parts only when somebody wants to see them", async () => {
  const long = Array.from({ length: 300 }, (_, index) => agent(`${index}`));
  const load = read({ a: { items: [user("one")] }, b: { items: [user("two", { mark: "m1" }), ...long] } });
  const loaded = await loadParts([A, B], load, nameOf);
  expect(load).toHaveBeenCalledOnce();
  expect(loaded).toMatchObject({ hasGap: true });
  expect(wordsOf((await loaded.earlier?.())?.items ?? [])).toEqual(["one"]);
});

it("leaves a note in the place of a part that is gone", async () => {
  const loaded = await loadParts([A, B], read({ b: { items: [user("two")] } }), nameOf);
  const [note, ...rest] = await whole(loaded);
  expect(note).toMatchObject({ type: "notice", level: "error" });
  expect((note as { text: string }).text).toContain("The part of this chat with Claude");
  expect(wordsOf(rest)).toEqual(["--- codex name of cx", "two"]);
});

it("says why a part cannot be shown, and keeps the list of tasks only at the end", async () => {
  const list = { id: SAVED_TASKS, type: "tool", name: "TodoWrite", input: {}, status: "done" } as ChatItem;
  const files = {
    a: { items: [user("one"), list] },
    b: { items: [], problem: "Cannot tell it" },
    c: { items: [user("three", { mark: "m3" }), list] },
  };
  const parts: ChatPart[] = [A, B, { provider: "opencode", sessionId: "c", mark: "m3" }];
  const all = await whole(await loadParts(parts, read(files), nameOf));
  expect(all.map(({ id }) => id)).toEqual(["u:one", "part:1", "lost:1", "part:2", "u:three", SAVED_TASKS]);
  expect((all[2] as { text: string }).text).toContain("Cannot tell it");
});

it("says at every part of a conversation that it cannot be shown, and what may be missing at the end of one", async () => {
  const hidden = { items: [], problem: "Cannot tell it" };
  const parts: ChatPart[] = [A, B, { ...A, first: "x", due: "begun" }];
  const loaded = { a: hidden, b: { items: [user("two", { mark: "m1" })], problem: "Some is missing" } };
  const ids = async (files: Record<string, Loaded>) =>
    (await whole(await loadParts(parts, read(files), nameOf))).map(({ id }) => id);
  expect(await ids(loaded)).toEqual(["lost:0", "part:1", "u:two", "partly:1", "part:2", "lost:2"]);
  // An agent that can neither tell it nor go on with it.
  const over = { ...loaded, a: { items: [], isOver: true } };
  expect(await ids(over)).toEqual(["lost:0", "part:1", "u:two", "partly:1", "part:2", "lost:2"]);
  const [first] = await whole(await loadParts(parts, read(over), nameOf));
  expect(first).toMatchObject({ text: expect.stringContaining("can neither show nor continue") });
});

it("keeps the old words of an agent in their place if the new ones have not come to it", async () => {
  const back = { ...A, mark: "m2", due: "unused" as const };
  const files = { a: { items: [user("one"), agent("1")] }, b: { items: [user("two", { mark: "m1" })] } };
  const all = await whole(await loadParts([A, B, back], read(files), nameOf));
  expect(wordsOf(all)).toEqual(["one", "1", "--- codex name of cx", "two", "--- claude"]);
});

const chat = (more: Partial<ChatTab> = {}): ChatTab => ({
  ...{ id: "t", projectId: "p", kind: "chat", title: "x", provider: "claude", sessionId: "a", model: "big" },
  ...more,
});

it("gives an agent that comes back its own conversation and only what it has missed", () => {
  const tab = chat();
  goOnWith(tab, { provider: "codex", accountId: "cx" }, { permissionMode: "plan" });
  expect(tab).toMatchObject({ provider: "codex", accountId: "cx", permissionMode: "plan", due: "unused" });
  expect([tab.sessionId, tab.model]).toEqual([undefined, undefined]);
  let items = withDivider(tab, [user("one"), agent("1"), user("waits", { queued: true })], "Work");
  expect(wordsOf(items)).toEqual(["one", "1", "--- codex Work", "waits"]);
  expect(missedBy(tab, items)).toEqual({ items: items.slice(0, 2), isAll: true });
  Object.assign(tab, { sessionId: "b", due: undefined, mark: "m1" });
  goOnWith(tab, { provider: "claude" });
  expect(tab).toMatchObject({ sessionId: "a", model: "big", due: "unused" });
  expect(tab.before?.map(({ sessionId }) => sessionId)).toEqual(["a", "b"]);
  items = withDivider(tab, [...items.slice(0, 3), agent("2")], undefined);
  expect(wordsOf(items)).toEqual(["one", "1", "--- codex Work", "2", "--- claude"]);
  expect(wordsOf(missedBy(tab, items).items)).toEqual(["2"]);
});

it("leaves nothing of an agent that was only chosen", () => {
  const tab = chat();
  const said = [user("one"), agent("1")];
  goOnWith(tab, { provider: "codex" });
  let items = withDivider(tab, said, undefined);
  goOnWith(tab, { provider: "opencode" });
  items = withDivider(tab, items, undefined);
  expect(wordsOf(items)).toEqual(["one", "1", "--- opencode"]);
  expect(partsOf(tab).map(({ provider }) => provider)).toEqual(["claude", "opencode"]);
  goOnWith(tab, { provider: "claude", accountId: "work" });
  expect(withDivider(tab, items, undefined)).toEqual(said);
  expect(tab).toMatchObject({ sessionId: "a", model: "big", accountId: "work" });
  expect([tab.before, tab.due]).toEqual([undefined, undefined]);
});

it("can find a chat again also if its last agent has never had a conversation", () => {
  const tab = chat({ before: [A], provider: "codex", sessionId: undefined, due: "begun" });
  expect(savedParts(tab)).toEqual([A]);
});

it("follows an agent that goes on under a new number, and keeps the tasks of each agent apart", () => {
  const tab = chat({ before: [A, B] });
  renumber(tab, "a2");
  expect([tab.sessionId, ...(tab.before ?? []).map(({ sessionId }) => sessionId)]).toEqual(["a2", "a2", "b"]);
  const todos = [{ content: "of the first", status: "pending" }];
  const list = { id: "l", type: "tool", name: "TodoWrite", input: { todos }, status: "done" } as ChatItem;
  expect(allTasks([list])).toHaveLength(1);
  expect(allTasks([list, { id: "part:1", type: "agent", provider: "codex" }])).toEqual([]);
});
