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
const agent: ChatAgent = {
  ...{ send: vi.fn(), interrupt: async () => undefined, answer: vi.fn(), stopWork: vi.fn(), close: vi.fn() },
  configure: async (options: ChatOptions) => options,
  report: async () => ({ limits: [], models: [], servers: [], problems: [] }),
  aside: async () => ({ text: "" }),
};
const provider: ChatProvider = {
  ...{ name: "Claude", modes: ["default"], sessions: {} as ChatProvider["sessions"], load: async () => null },
  start: (_start, events) => {
    tell = events;
    return { ...agent };
  },
};
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };
const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };

let root: string;
let chats: Chats;
let tab: ChatTab;
const shown = async () => (await chats.open("t")).info.model;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-unit-"));
  const store = new Store(root, () => undefined);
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
  rmSync(root, { recursive: true, force: true });
});
const open = async (model?: string) => {
  tab.model = model;
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
};

it("names no model until the agent has told what an old choice of the default is", async () => {
  await open("default");
  expect(await shown()).toBeUndefined();
  tell.info({ model: "opus" });
  expect(await shown()).toBe("opus");
  expect(tab.model).toBe("default");
});

it("follows a model that was changed in the conversation itself, and keeps it for the next start", async () => {
  await open("opus");
  tell.info({ model: "opus" });
  tell.info({ model: "haiku" });
  expect([await shown(), tab.model]).toEqual(["haiku", "haiku"]);
  await chats.configure("t", { model: "sonnet" });
  expect([await shown(), tab.model]).toEqual(["sonnet", "sonnet"]);
});

it("shows the model in force if the choice is not to be had, but does not forget the choice", async () => {
  await open("opus[1m]");
  tell.info({ model: "opus" });
  expect([await shown(), tab.model]).toEqual(["opus", "opus[1m]"]);
});

it("starts an agent that has ended when it is needed for a side question", async () => {
  await open();
  const running = await chats.awake("t");
  expect(await chats.awake("t")).toBe(running);
  tell.ended("crash");
  expect(await chats.awake("t")).not.toBe(running);
});

it("does not make a choice for a user who has made none", async () => {
  await open();
  tell.info({ model: "opus" });
  tell.info({ model: "haiku" });
  expect(await shown()).toBe("haiku");
  expect(tab.model).toBeUndefined();
});

it("takes only the permissions the agent has", async () => {
  await open();
  tell.info({ modes: ["build", "plan"] });
  await expect(chats.configure("t", { permissionMode: "yolo" })).rejects.toThrow("yolo");
  expect(tab.permissionMode).toBeUndefined();
  // Before the agent has told them, it decides itself.
  tell.info({ modes: [] });
  await expect(chats.configure("t", { permissionMode: "yolo" })).resolves.toBeUndefined();
});
