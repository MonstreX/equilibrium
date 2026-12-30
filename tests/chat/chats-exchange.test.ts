import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentEvents, AgentStart, ChatMessage, ChatProvider } from "../../src/main/chat/agent";
import { Chats } from "../../src/main/chat/chats";
import { NotInstalled } from "../../src/main/env/find";
import { Store } from "../../src/main/store";
import type { ChatTab } from "../../src/shared/types";

vi.mock("../../src/main/env/stop", () => ({ TAB_VARIABLE: "ADE_TAB", stopTab: async () => undefined }));

const root = mkdtempSync(join(tmpdir(), "ade-exchange-"));
const jobs = { ready: async () => undefined, add: vi.fn(), stop: async () => undefined };
const events = { info: vi.fn(), item: vi.fn(), reset: vi.fn(), returned: vi.fn(), state: vi.fn(), limits: vi.fn() };
const NEXT = { provider: "claude", accountId: "work" } as const;
const IMAGE = { mediaType: "image/png" as const, base64: "AAAA" };

/** The agents in the order of their start, each with what it has got. */
let agents: { events: AgentEvents; start: AgentStart; got: ChatMessage[]; isClosed: boolean }[];
let failure: Error | undefined;
/** The agent answers only after this. */
let answering: Promise<void> | undefined;
let store: Store;
let chats: Chats;
let tab: ChatTab;

const provider = {
  name: "Claude",
  modes: [],
  start: (start, events) => {
    if (failure) throw failure;
    const one = { events, start, got: [] as ChatMessage[], isClosed: false };
    agents.push(one);
    return {
      send: (message) => one.got.push(message),
      // It has begun with the first one.
      takeBack: async (ids) => {
        await answering;
        return ids.filter((id) => one.got.slice(1).some((message) => message.id === id));
      },
      close: () => (one.isClosed = true),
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
  sessions: {} as ChatProvider["sessions"],
  load: async () => null,
} satisfies ChatProvider;

const items = async () => (await chats.open("t")).items;
const textsOf = (one: number) => agents[one].got.map(({ text }) => text);

beforeEach(async () => {
  vi.clearAllMocks();
  agents = [];
  failure = undefined;
  answering = undefined;
  store = new Store(root, () => undefined);
  store.state.projects = [
    {
      ...{ id: "p", name: "p", path: root, env: "win", color: "#000000", provider: "claude" },
      ...{ accounts: {}, commands: [], allowedSites: [] },
    },
  ];
  tab = { id: "t", projectId: "p", kind: "chat", title: "Claude chat", provider: "claude" };
  store.state.tabs = [tab];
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
const started = async () => {
  await chats.open("t");
  await vi.waitFor(() => expect(chats.states().t).toBe("idle"));
};

it("gives the queue of the old agent to the next one, with pictures and in order", async () => {
  await started();
  for (const text of ["first", "second", "third"]) await chats.send("t", { text, images: [IMAGE] });
  const [first] = tab.waiting ?? [];
  agents[0].events.taken(first.id);
  const change = vi.fn(async () => expect(agents[0].isClosed).toBe(true));
  await chats.exchange("t", change);
  expect(change).toHaveBeenCalledOnce();
  expect(textsOf(1)).toEqual(["second", "third"]);
  expect(agents[1].got[0].images).toEqual([IMAGE]);
  expect(tab.draft).toBeUndefined();
  expect((await items()).map((item) => item.type === "user" && [item.text, item.queued])).toEqual([
    ["first", false],
    // The next agent begins with it at once.
    ["second", false],
    ["third", true],
  ]);
  // The old agent may still say that it has taken one, but it will not answer.
  await vi.waitFor(() => expect(tab.waiting?.map(({ text }) => text)).toEqual(["second", "third"]));
});

it("holds the queue and new messages for the next agent, also while something runs in the background", async () => {
  await started();
  await chats.send("t", { text: "first", images: [] });
  await chats.send("t", { text: "second", images: [IMAGE] });
  tab.switchTo = NEXT;
  await chats.hold("t");
  await chats.send("t", { text: "third", images: [] });
  expect(textsOf(0)).toEqual(["first", "second"]);
  agents[0].events.info({ status: "idle", background: [{ id: "b", title: "server" }] as never });
  await chats.send("t", { text: "fourth", images: [] });
  expect(textsOf(0)).toEqual(["first", "second"]);
  expect(tab.waiting?.map(({ text }) => text)).toEqual(["second", "third", "fourth"]);
  await chats.exchange("t", async () => {
    delete tab.switchTo;
  });
  expect(textsOf(1)).toEqual(["second", "third", "fourth"]);
  expect(agents[1].got[0].images).toEqual([IMAGE]);
});

it("gives everything back to the same agent if nobody else is to go on", async () => {
  await started();
  await chats.send("t", { text: "first", images: [] });
  await chats.send("t", { text: "second", images: [] });
  tab.switchTo = NEXT;
  await chats.hold("t");
  await chats.send("t", { text: "third", images: [] });
  await chats.release("t");
  expect(textsOf(0)).toEqual(["first", "second"]);
  delete tab.switchTo;
  await chats.release("t");
  await chats.release("t");
  expect(textsOf(0)).toEqual(["first", "second", "second", "third"]);
});

it("keeps the order if the user thinks better of it before the agent has given its queue back", async () => {
  await started();
  for (const text of ["first", "second"]) await chats.send("t", { text, images: [] });
  let answer: () => void = () => undefined;
  answering = new Promise((done) => (answer = done));
  tab.switchTo = NEXT;
  const holding = chats.hold("t");
  await chats.send("t", { text: "third", images: [] });
  delete tab.switchTo;
  await chats.release("t");
  await chats.send("t", { text: "fourth", images: [] });
  expect(textsOf(0)).toEqual(["first", "second"]);
  answer();
  await holding;
  expect(textsOf(0).slice(2)).toEqual(["second", "third", "fourth"]);
});

it("does not lose what waits if the agent is started again meanwhile", async () => {
  await started();
  await chats.send("t", { text: "first", images: [] });
  tab.switchTo = NEXT;
  await chats.send("t", { text: "second", images: [] });
  await chats.restart("t");
  expect(textsOf(1)).toEqual([]);
  expect(tab.waiting?.map(({ text }) => text)).toEqual(["second"]);
  delete tab.switchTo;
  await chats.restart("t");
  expect(textsOf(2)).toEqual(["second"]);
});

it("does not believe the old agent that it has taken a message meanwhile", async () => {
  await started();
  await chats.send("t", { text: "first", images: [] });
  await chats.send("t", { text: "second", images: [] });
  const [first, second] = tab.waiting ?? [];
  agents[0].events.taken(first.id);
  await chats.exchange("t", async () => agents[0].events.taken(second.id));
  expect(textsOf(1)).toEqual(["second"]);
});

it("starts the agent again also if the change has failed", async () => {
  await started();
  await expect(chats.exchange("t", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(agents).toHaveLength(2);
  expect(chats.states().t).toBe("idle");
});

it("gives the queue back to the user if the next agent does not start", async () => {
  await started();
  await chats.send("t", { text: "first", images: [] });
  await chats.send("t", { text: "second", images: [] });
  agents[0].events.taken(tab.waiting?.[0].id ?? "");
  await expect(
    chats.exchange("t", async () => {
      failure = new Error("no such program");
    }),
  ).rejects.toThrow("no such program");
  expect(tab.draft).toBe("second");
  expect(tab.waiting).toBeUndefined();
});

it("knows by the end of an agent that it was never there, also in WSL", async () => {
  await started();
  const last = async () => (await items()).at(-1);
  agents[0].events.ended(new NotInstalled("OpenCode was not found"));
  expect(await last()).toMatchObject({ needs: "install" });
  for (const [words, needs] of [
    ["env: ‘claude’: No such file or directory", "install"],
    ["/usr/bin/opencode: command not found in this system", "install"],
    ["hook: rg: command not found", undefined],
  ]) {
    await chats.restart("t");
    agents.at(-1)?.events.ended(words);
    expect(await last()).toMatchObject({ text: words, needs });
  }
});

it("does not take the login for lost because the old conversation says so", async () => {
  await started();
  const lost = { id: "t:end", type: "notice", level: "error", text: "401", needs: "login" } as const;
  agents[0].events.item(lost);
  expect((await items()).at(-1)).toMatchObject({ needs: "login" });
  await chats.restart("t");
  // Codex tells all of it again when it starts.
  agents[1].events.item(lost, true);
  expect((await items()).at(-1)).toMatchObject({ text: "401", needs: undefined });
});

it("says that an agent is not installed, until it starts", async () => {
  failure = new NotInstalled("Codex was not found");
  await chats.open("t");
  await vi.waitFor(async () =>
    expect((await items()).at(-1)).toMatchObject({ text: "Codex was not found", needs: "install" }),
  );
  // Another try too early changes nothing, and says it only once.
  await expect(chats.restart("t")).rejects.toThrow("Codex was not found");
  await expect(chats.send("t", { text: "hello", images: [] })).rejects.toThrow("Codex was not found");
  expect((await items()).filter((item) => item.type === "notice" && item.needs)).toHaveLength(1);
  expect((await items()).at(-1)).toMatchObject({ needs: "install" });
  failure = undefined;
  await chats.restart("t");
  expect((await items()).at(-1)).toMatchObject({ text: "Codex was not found", needs: undefined });
});
