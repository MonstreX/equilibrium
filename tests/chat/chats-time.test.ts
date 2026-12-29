import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvents, ChatAgent, ChatProvider } from "../../src/main/chat/agent";
import { Chats } from "../../src/main/chat/chats";
import { Store } from "../../src/main/store";
import type { ChatItem } from "../../src/shared/types";

vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab: async () => undefined }));

let tell: AgentEvents;
const agent = { send: vi.fn(), close: vi.fn() } as unknown as ChatAgent;
const load = vi.fn<ChatProvider["load"]>(async () => null);
const provider = {
  ...{ name: "Codex", modes: ["default"], load },
  start: (_start: unknown, events: AgentEvents) => {
    tell = events;
    return { ...agent };
  },
} as unknown as ChatProvider;
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };
const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };

let root: string;
let store: Store;
let chats: Chats;
let now = 1000;

const times = async () => (await chats.open("t")).items.map(({ id, at }) => [id, at]);
const text = (id: string, more: Partial<ChatItem> = {}) => ({ id, type: "text", text: id, ...more }) as ChatItem;

beforeEach(async () => {
  vi.clearAllMocks();
  now = 1000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "codex" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  store.state.tabs.push({ ...{ id: "t", projectId: "p", kind: "chat", title: "Codex chat" }, provider: "codex" });
  chats = new Chats(
    store,
    jobs,
    () => provider,
    () => undefined,
    events,
  );
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await chats.closeAll();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("remembers when something has begun, not when it has changed last", async () => {
  tell.item(text("a", { type: "text", streaming: true }));
  now = 2000;
  tell.item(text("a"));
  tell.item(text("b"));
  // The agent knows it better.
  tell.item(text("c", { at: 1500 }));
  expect(await times()).toEqual([
    ["a", 1000],
    ["b", 2000],
    ["c", 1500],
  ]);
});

it("does not take the start of the agent for the time of an old message", async () => {
  tell.item(text("live"));
  now = 2000;
  tell.item(text("old"), true);
  tell.item(text("live"), true);
  expect(await times()).toEqual([
    ["live", 1000],
    ["old", undefined],
  ]);
});

it("gives a message that has waited the time at which the agent has taken it", async () => {
  tell.info({ status: "working" });
  await chats.send("t", { text: "next", images: [] });
  const [[id, sent]] = await times();
  expect(sent).toBe(1000);
  now = 5000;
  tell.taken(String(id));
  expect(await times()).toEqual([[id, 5000]]);
});
