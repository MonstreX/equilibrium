import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvents, ChatAgent, ChatOptions, ChatProvider } from "../../src/main/chat/agent";
import { Chats } from "../../src/main/chat/chats";
import { Store } from "../../src/main/store";
import type { ChatTab } from "../../src/shared/types";

vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab: async () => undefined }));

let tell: AgentEvents;
const close = vi.fn();
const agent: ChatAgent = {
  ...{ send: vi.fn(), interrupt: async () => undefined, answer: vi.fn(), stopWork: vi.fn(), close },
  configure: async (options: ChatOptions) => options,
  report: async () => ({ limits: [], models: [], servers: [], problems: [] }),
  aside: async () => ({ text: "" }),
};
const start = vi.fn<ChatProvider["start"]>((_start, events) => {
  tell = events;
  return { ...agent };
});
const provider: ChatProvider = {
  ...{ name: "Claude", modes: ["default"], sessions: {} as ChatProvider["sessions"], load: async () => null, start },
};
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };
const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };

let root: string;
let store: Store;
let chats: Chats;
let tab: ChatTab;

const open = async () => {
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
};

beforeEach(() => {
  vi.clearAllMocks();
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  store = new Store(root, () => undefined);
  store.state.projects.push({
    ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
    ...{ accounts: {}, commands: [], allowedSites: [] },
  });
  tab = { id: "t", projectId: "p", kind: "chat", title: "Claude chat", provider: "claude" };
  store.state.tabs.push(tab);
  chats = new Chats(
    store,
    jobs,
    () => provider,
    () => undefined,
    events,
  );
});
afterEach(async () => {
  await chats.closeAll();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("rests with its project: the agent ends, nothing starts it meanwhile, and later the conversation goes on", async () => {
  await open();
  const { sessionId } = tab;
  tell.item({ id: "1", type: "text", text: "Not this one." });
  tell.item({ id: "2", type: "text", text: "## Done\n**Two** files, see `a.ts`:\n```js\nrun();\n```" });
  tell.item({ id: "3", type: "notice", level: "info", text: "said by the app" });
  await chats.send("t", { text: "not taken", images: [] });
  store.project("p").inactive = true;
  await chats.rest("t");
  expect(close).toHaveBeenCalledTimes(1);
  expect(chats.states()).toEqual({});
  expect(tab.last).toBe("Done\nTwo files, see a.ts:\n\nrun();");
  // What the agent has not taken is a draft again.
  expect(tab.draft).toBe("not taken");
  await expect(chats.open("t")).rejects.toThrow("inactive");
  expect(start).toHaveBeenCalledTimes(1);

  delete store.project("p").inactive;
  await open();
  expect(start.mock.lastCall?.[0].sessionId).toBe(sessionId);
});

it("keeps no more of the last answer than a preview has room for", async () => {
  await open();
  tell.item({ id: "1", type: "text", text: "😀".repeat(301) });
  await chats.rest("t");
  expect(tab.last).toBe(`${"😀".repeat(300)}…`);
});

it("forgets the answer kept for the preview when the conversation goes on", async () => {
  await open();
  tell.item({ id: "1", type: "text", text: "old" });
  await chats.rest("t");
  expect(tab.last).toBe("old");
  await open();
  expect(tab.last).toBeUndefined();
});

it("can be opened again also after an end that has failed", async () => {
  await open();
  close.mockImplementationOnce(() => {
    throw new Error("It does not end.");
  });
  await expect(chats.rest("t")).rejects.toThrow("does not end");
  await open();
  expect(start).toHaveBeenCalledTimes(2);
});

it("says so if an agent goes on with a conversation but cannot show it", async () => {
  tab.sessionId = "s";
  const load = vi.spyOn(provider, "load").mockResolvedValue({ items: [], problem: "Nothing to show" });
  await open();
  load.mockRestore();
  expect(start.mock.calls[0][0]).toMatchObject({ sessionId: "s", resume: true });
  expect((await chats.open("t")).items).toMatchObject([{ type: "notice", text: "Nothing to show" }]);
});

it("says that a new conversation begins if the agent has lost the old one", async () => {
  tab.sessionId = "s";
  await open();
  // Claude Code gets its number before there is anything to find.
  expect((await chats.open("t")).items).toEqual([]);
  await chats.rest("t");
  provider.givesNumber = true;
  await open();
  delete provider.givesNumber;
  expect(start.mock.lastCall?.[0].resume).toBe(false);
  expect((await chats.open("t")).items).toMatchObject([{ type: "notice", text: expect.stringContaining("a new one") }]);
});

it("does not take an answer for finished that the app has cut off", async () => {
  await open();
  await chats.send("t", { text: "hello", images: [] });
  events.state.mockClear();
  await chats.restart("t");
  const told = events.state.mock.calls.map(([, state, acted]) => [state, acted]);
  expect(told).toContainEqual(["exited", false]);
  expect(told.filter(([, acted]) => acted)).toEqual([]);
});
