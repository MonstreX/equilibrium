import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatSwitch } from "../../src/main/ipc/chat-switch";
import { Store } from "../../src/main/store";
import type { SwitchResult } from "../../src/shared/api";
import type { Account, ChatTab, Project, TabState } from "../../src/shared/types";

const root = mkdtempSync(join(tmpdir(), "ade-switch-"));
const main: Account = { id: "main", provider: "claude", env: "win", name: "Main", dir: null };
const accounts = [main, { ...main, id: "work", name: "Work", dir: "w" }];
const WORK = { provider: "claude", accountId: "work" } as const;

let store: Store;
let switches: ChatSwitch;
const states: Record<string, TabState> = {};
const order: string[] = [];
const chats = {
  states: () => states,
  hold: vi.fn(async (_tabId: string) => undefined),
  release: vi.fn(async (_tabId: string) => undefined),
  handTo: vi.fn(async (_tabId: string, _to: unknown, _name?: string) => undefined),
  exchange: vi.fn(async (tabId: string, change: () => Promise<void>) => {
    order.push(`end ${tabId}`);
    states[tabId] = "exited";
    try {
      await change();
    } finally {
      order.push(`start ${tabId}`);
      states[tabId] = "idle";
    }
  }),
};
const desk = {
  ownAccount: vi.fn((_project: unknown, accountId: string | undefined) => accountId),
  shareWith: vi.fn(async (): Promise<SwitchResult> => ({ status: "ok" })),
  whenFree: vi.fn((_projectId: string, _accountId: string, work: () => Promise<void>) => work()),
  switchTab: vi.fn(async (tabId: string): Promise<SwitchResult> => {
    order.push(`switch ${tabId}`);
    return { status: "ok" };
  }),
};
const tell = vi.fn();
const chat = (id: string) => store.tab(id) as ChatTab;
const settled = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  vi.clearAllMocks();
  order.length = 0;
  store = new Store(root, () => undefined);
  store.state.accounts = accounts;
  store.state.tabs = ["t", "u"].map(
    (id): ChatTab => ({ id, projectId: "p", kind: "chat", title: id, provider: "claude" }),
  );
  for (const id of ["t", "u"]) states[id] = "working";
  switches = new ChatSwitch(store, chats, desk, tell);
});
afterEach(() => {
  store.flush();
  rmSync(root, { recursive: true, force: true });
});

it("switches at once while the agent rests, or if its answer may be cut off", async () => {
  const { chatSwitch } = switches.handlers();
  states.t = "idle";
  expect(await chatSwitch("t", WORK, { later: true })).toEqual({ status: "ok" });
  expect(order).toEqual(["end t", "switch t", "start t"]);
  states.t = "working";
  expect(await chatSwitch("t", WORK, {})).toEqual({ status: "busy" });
  expect(order).toHaveLength(3);
  await chatSwitch("t", WORK, { stop: true });
  expect(order.slice(3)).toEqual(["end t", "switch t", "start t"]);
  expect(desk.switchTab).toHaveBeenLastCalledWith("t", "work");
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("starts the next agent only once if the user does not want to wait any more", async () => {
  const { chatSwitch } = switches.handlers();
  await chatSwitch("t", WORK, { later: true });
  chats.exchange.mockImplementationOnce(async (tabId, change) => {
    // The end of the agent is a rest as well.
    switches.tabState(tabId, "exited");
    await change();
    states[tabId] = "idle";
  });
  await chatSwitch("t", WORK, { stop: true });
  await settled();
  expect(chats.exchange).toHaveBeenCalledOnce();
});

it("holds no chat while another change is under way, and cuts off only what it may", async () => {
  const { chatSwitch } = switches.handlers();
  let free: () => void = () => undefined;
  desk.whenFree.mockImplementationOnce(async (_projectId, _accountId, work) => {
    await new Promise<void>((done) => (free = done));
    await work();
  });
  await chatSwitch("t", WORK, { later: true });
  states.t = "idle";
  switches.tabState("t", "idle");
  await settled();
  expect(chats.exchange).not.toHaveBeenCalled();
  // The agent has begun with the next message meanwhile, so its end is waited for.
  states.t = "working";
  free();
  await settled();
  expect(chats.exchange).not.toHaveBeenCalled();
  expect(chat("t").switchTo).toEqual(WORK);
  states.t = "idle";
  switches.tabState("t", "idle");
  await settled();
  expect(order).toEqual(["end t", "switch t", "start t"]);
});

it("follows a newer choice that comes while the agent is being changed, and ends when the app does", async () => {
  const { chatSwitch } = switches.handlers();
  states.t = "idle";
  desk.switchTab.mockImplementationOnce(async () => {
    states.t = "working";
    await chatSwitch("t", { provider: "claude", accountId: "main" }, { stop: true });
    return { status: "ok" };
  });
  await chatSwitch("t", WORK, {});
  await settled();
  expect(desk.switchTab.mock.calls.map((call: unknown[]) => call[1])).toEqual(["work", "main"]);

  // An app that ends changes nothing any more, and asks nobody again and again.
  chats.exchange.mockClear();
  chats.exchange.mockResolvedValueOnce(undefined);
  states.t = "idle";
  await chatSwitch("t", WORK, {});
  await settled();
  expect(chats.exchange).toHaveBeenCalledOnce();
  expect(chat("t").switchTo).toEqual(WORK);
});

it("keeps new work from the agent while another one is to go on, and gives it back after a cancel", async () => {
  const { chatSwitch, chatStay } = switches.handlers();
  await chatSwitch("t", WORK, { later: true });
  expect(chats.hold.mock.calls).toEqual([["t"]]);
  expect(chats.release).not.toHaveBeenCalled();
  await chatStay("t");
  expect(chats.release.mock.calls).toEqual([["t"]]);
});

it("does not lose the wish to stop while it waits for another change", async () => {
  const { chatSwitch } = switches.handlers();
  let free: () => void = () => undefined;
  desk.whenFree.mockImplementationOnce(async (_projectId, _accountId, work) => {
    await new Promise<void>((done) => (free = done));
    await work();
  });
  states.t = "idle";
  const first = chatSwitch("t", WORK, { later: true });
  await settled();
  states.t = "working";
  await chatSwitch("t", WORK, { stop: true });
  free();
  await first;
  expect(order).toEqual(["end t", "switch t", "start t"]);
});

it("tells the one who has asked if it does not work at once", async () => {
  states.t = "idle";
  desk.switchTab.mockResolvedValueOnce({ status: "busy" });
  await expect(switches.handlers().chatSwitch("t", WORK, {})).rejects.toThrow("“t”");
  expect(tell).not.toHaveBeenCalled();
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("waits for the end of the answer and of the work in the background", async () => {
  await switches.handlers().chatSwitch("t", WORK, { later: true });
  expect(chat("t").switchTo).toEqual(WORK);
  // The conversations are common already, so nothing has to be asked when nobody is there.
  expect(desk.shareWith).toHaveBeenCalledWith("p", "work", undefined);
  for (const state of ["attention", "working", "background"] as const) switches.tabState("t", state);
  await settled();
  expect(desk.switchTab).not.toHaveBeenCalled();
  states.t = "idle";
  switches.tabState("t", "idle");
  switches.tabState("t", "exited");
  await settled();
  expect(order).toEqual(["end t", "switch t", "start t"]);
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("asks about a merge at once, and plans nothing until there is an answer", async () => {
  const merge: SwitchResult = { status: "merge", files: 1, links: [], backupDir: "b" };
  desk.shareWith.mockResolvedValueOnce(merge);
  expect(await switches.handlers().chatSwitch("t", WORK, { later: true })).toEqual(merge);
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("stays if the user has thought better of it", async () => {
  const { chatSwitch, chatStay } = switches.handlers();
  await chatSwitch("t", WORK, { later: true });
  await chatStay("t");
  switches.tabState("t", "idle");
  await settled();
  expect(order).toEqual([]);
});

it("does not wait for an answer that has ended while the conversations were being connected", async () => {
  desk.shareWith.mockImplementationOnce(async () => {
    states.t = "idle";
    return { status: "ok" };
  });
  await switches.handlers().chatSwitch("t", WORK, { later: true });
  await settled();
  expect(order).toEqual(["end t", "switch t", "start t"]);
});

it("says so once if it does not work, and the agent goes on as before", async () => {
  await switches.handlers().chatSwitch("t", WORK, { later: true });
  desk.switchTab.mockResolvedValueOnce({ status: "busy" });
  states.t = "idle";
  switches.tabState("t", "idle");
  await settled();
  expect(order).toEqual(["end t", "start t"]);
  expect(tell.mock.calls).toEqual([[expect.stringContaining("“t”")]]);
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("lets another agent take over, with its account or without any", async () => {
  store.state.projects = [{ id: "p", env: "win" } as Project];
  store.state.accounts = [...accounts, { ...main, id: "cx", provider: "codex", name: "Codex work" }];
  states.t = "idle";
  await switches.handlers().chatSwitch("t", { provider: "codex", accountId: "cx" }, {});
  expect(desk.shareWith).toHaveBeenCalledWith("p", "cx", undefined);
  expect(chats.handTo).toHaveBeenLastCalledWith("t", { provider: "codex", accountId: "cx" }, "Codex work");
  // One without accounts, and after the answer.
  states.t = "working";
  await switches.handlers().chatSwitch("t", { provider: "opencode" }, { later: true });
  expect(chat("t").switchTo).toEqual({ provider: "opencode" });
  expect(chats.handTo).toHaveBeenCalledOnce();
  states.t = "idle";
  switches.tabState("t", "idle");
  await settled();
  expect(chats.handTo).toHaveBeenLastCalledWith("t", { provider: "opencode" }, undefined);
  expect(desk.switchTab).not.toHaveBeenCalled();
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("refuses an agent whose conversation is open in another tab", async () => {
  store.state.projects = [{ id: "p", env: "win" } as Project];
  states.t = "idle";
  Object.assign(chat("t"), { before: [{ provider: "codex", sessionId: "c" }] });
  Object.assign(chat("u"), { provider: "codex", sessionId: "c" });
  await expect(switches.handlers().chatSwitch("t", { provider: "codex" }, {})).rejects.toThrow("“u”");
  expect(chats.handTo).not.toHaveBeenCalled();
  expect(chat("t")).not.toHaveProperty("switchTo");
});

it("refuses an account of another agent", async () => {
  await expect(switches.handlers().chatSwitch("t", { provider: "codex", accountId: "work" }, {})).rejects.toThrow();
  store.state.accounts = [{ ...accounts[1], provider: "codex" }];
  await expect(switches.handlers().chatSwitch("t", WORK, {})).rejects.toThrow();
});
