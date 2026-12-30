import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { codex } from "../../src/main/agents/codex/chat";
import type { Params, RpcEvents } from "../../src/main/agents/rpc";
import { Chats } from "../../src/main/chat/chats";
import { ChatSwitch } from "../../src/main/ipc/chat-switch";
import { Store } from "../../src/main/store";
import type { ChatTab } from "../../src/shared/types";

/** The programs in the order of their start, each with the messages it has begun with. */
const servers: { events: RpcEvents; got: string[] }[] = [];

vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab: async () => undefined }));
vi.mock("../../src/main/agents/codex/server", async (original) => {
  const real = await original<typeof import("../../src/main/agents/codex/server")>();
  const start = async (_start: unknown, events: RpcEvents, started: (made: unknown) => void) => {
    const server = { events, got: [] as string[] };
    servers.push(server);
    const answers: Record<string, (params: Params) => unknown> = {
      "thread/start": () => ({ thread: { id: "own" }, model: "m", approvalPolicy: "never", sandbox: {} }),
      "turn/start": ({ input }) => {
        server.got.push((input as { text: string }[])[0].text);
        return { turn: { id: "turn" } };
      },
    };
    const request = async (method: string, params: Params = {}) => answers[method]?.(params) ?? {};
    const made = { request, close: vi.fn(), process: { once: (_name: string, end: () => void) => end() } };
    started(made);
    return made;
  };
  return { ...real, CodexServer: { start } };
});

const root = mkdtempSync(join(tmpdir(), "ade-codex-switch-"));
const WORK = { provider: "codex", accountId: "work" } as const;
let store: Store;
let chats: Chats;
let switches: ChatSwitch;
let tab: ChatTab;

beforeEach(async () => {
  servers.length = 0;
  store = new Store(root, () => undefined);
  store.state.projects = [
    {
      ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "codex" },
      ...{ accounts: {}, commands: [], allowedSites: [] },
    },
  ];
  store.state.accounts = [{ id: "work", provider: "codex", env: "win", name: "Work", dir: "w" }];
  tab = { id: "t", projectId: "p", kind: "chat", title: "Codex chat", provider: "codex" };
  store.state.tabs = [tab];
  const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };
  const state = (tabId: string, now: Parameters<ChatSwitch["tabState"]>[1]) => switches.tabState(tabId, now);
  const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state, limits: vi.fn() };
  const provider = { ...codex, load: async () => null };
  chats = new Chats(
    store,
    jobs,
    () => provider,
    () => undefined,
    events,
  );
  const desk = {
    ownAccount: (_project: unknown, accountId: string | undefined) => accountId,
    shareWith: async () => ({ status: "ok" }) as const,
    whenFree: (_projectId: string, _accountId: string, work: () => Promise<void>) => work(),
    switchTab: async (_tabId: string, accountId: string) => {
      tab.accountId = accountId;
      return { status: "ok" } as const;
    },
  };
  switches = new ChatSwitch(store, chats, desk, vi.fn());
  await chats.open("t");
  for (const text of ["one", "two", "three"]) await chats.send("t", { text, images: [] });
  await vi.waitFor(() => expect(servers[0]?.got).toEqual(["one"]));
});
afterEach(async () => {
  await chats.closeAll();
  store.flush();
  rmSync(root, { recursive: true, force: true });
});
const answered = (one: number) =>
  servers[one].events.notified?.("turn/completed", { threadId: "own", turn: { id: "turn", status: "completed" } });

it("switches Codex after this answer, and not after its whole queue", async () => {
  await switches.handlers().chatSwitch("t", WORK, { later: true });
  answered(0);
  await vi.waitFor(() => expect(servers[1]?.got).toEqual(["two"]));
  expect(tab.accountId).toBe("work");
  answered(1);
  await vi.waitFor(() => expect(servers[1].got).toEqual(["two", "three"]));
  expect(servers[0].got).toEqual(["one"]);
});

it("lets Codex go on with its queue if the user thinks better of it", async () => {
  await switches.handlers().chatSwitch("t", WORK, { later: true });
  await switches.handlers().chatStay("t");
  answered(0);
  await vi.waitFor(() => expect(servers[0].got).toEqual(["one", "two"]));
  answered(0);
  await vi.waitFor(() => expect(servers[0].got).toEqual(["one", "two", "three"]));
  expect(servers).toHaveLength(1);
});
