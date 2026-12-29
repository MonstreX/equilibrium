import { existsSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Order } from "../../src/main/browser/orders";
import { BrowserDesk } from "../../src/main/ipc/browser";
import type { BrowserTab, Tab } from "../../src/shared/types";
import { place } from "./stage";

const here = place();
let desk: BrowserDesk;
const order = vi.fn((one: Order) => {
  const report = { site: null, about: "", answer: "done" };
  setImmediate(() => desk.remote.done(one.id, { report }));
});
const events = {
  ...{ order, cancel: vi.fn(), tell: vi.fn(), release: vi.fn() },
  ...{ agents: vi.fn(), waits: vi.fn() },
};

beforeEach(() => {
  vi.clearAllMocks();
  const paths = { program: "C:\\ADE.exe", script: "C:\\bridge.cjs", run: join(here.root, "run") };
  desk = new BrowserDesk(here.store, paths, events);
  desk.remote.joined();
});

const tabs = () => here.store.state.tabs.filter((tab): tab is BrowserTab => tab.kind === "browser");
const open = (url?: string) => desk.handlers().openBrowser("p", url) as BrowserTab;
const activate = (tab: Tab) => {
  here.store.update((state) => (state.activeTabs.p = tab.id));
  desk.shown(tab);
};

/** The tab in which an agent does its next action. */
async function used(): Promise<string> {
  const access = desk.accessFor("agent");
  const [mine, its] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([access?.server().connect(its), client.connect(mine)]);
  await client.callTool({ name: "read", arguments: {} });
  await client.close();
  return order.mock.calls.at(-1)?.[0].tabId ?? "";
}

describe("the tab an agent works in", () => {
  it("is a new one if there is none, and the user stays where they are", async () => {
    const id = await used();
    expect(tabs().map((tab) => tab.id)).toEqual([id]);
    expect(here.store.state.activeTabs.p).toBe("agent");
    expect(await used()).toBe(id);
  });

  it("is the one the user sees, else the one that was used last", async () => {
    const [one, two, three] = [open(), open(), open()];
    expect(await used()).toBe(three.id);
    activate(one);
    expect(await used()).toBe(one.id);
    activate(here.store.tab("agent"));
    expect(await used()).toBe(one.id);
    here.store.update((state) => (state.tabs = state.tabs.filter(({ id }) => id !== one.id)));
    expect([two.id, three.id]).toContain(await used());
  });
});

it("does nothing for an agent whose project is put aside, and opens no tab there", async () => {
  here.store.update((state) => (state.projects[0].inactive = true));
  await used();
  expect(order).not.toHaveBeenCalled();
  expect(events.waits).not.toHaveBeenCalled();
  expect(() => open("localhost:3000")).toThrow("inactive");
  expect(tabs()).toEqual([]);
});

describe("a browser tab", () => {
  it("has the name of its page unless the user has given another one", () => {
    const tab = open("localhost:3000");
    expect(tab).toMatchObject({ title: "Browser", url: "http://localhost:3000/" });
    desk.pageAt(tab.id, "http://localhost:3000/a", "Shop");
    expect(tabs()[0]).toMatchObject({ title: "Shop", url: "http://localhost:3000/a", titled: true });
    here.store.update(() => Object.assign(tab, { title: "Mine", renamed: true }));
    desk.pageAt(tab.id, "http://localhost:3000/b", "Cart");
    expect(tabs()[0]).toMatchObject({ title: "Mine", url: "http://localhost:3000/b" });
    // Late words of a page whose tab is closed, or that is no browser at all.
    desk.pageAt("gone", "http://localhost/", "x");
    desk.pageAt("agent", "http://localhost/", "x");
    expect(here.store.tab("agent").title).toBe("Chat");
  });

  it("opens the pages of its links, and takes the user along only from the page they look at", () => {
    const tab = open("localhost:3000");
    desk.pageOpens(tab.id, "http://localhost:3000/new");
    const fresh = tabs()[1];
    expect(fresh.url).toBe("http://localhost:3000/new");
    expect(here.store.state.activeTabs.p).toBe(fresh.id);
    desk.pageOpens(tab.id, "http://localhost:3000/hidden");
    expect(tabs()).toHaveLength(3);
    expect(here.store.state.activeTabs.p).toBe(fresh.id);
    expect(() => desk.pageOpens(tab.id, "file:///C:/a")).toThrow();
  });
});

it("gives the page back to the user, in the core and in the window", async () => {
  const id = await used();
  expect(desk.handlers().browserAgents().driven).toEqual([id]);
  desk.handlers().browserTake(id);
  expect(events.release).toHaveBeenCalledWith(id);
  expect(desk.handlers().browserAgents().driven).toEqual([]);
  const orders = order.mock.calls.length;
  // The end of the answer is no message of the user, and neither is a new line in a text.
  desk.tabState("agent", "idle");
  desk.userTyped("agent", "a");
  desk.userTyped("agent", "\x1b\r");
  await used();
  expect(order).toHaveBeenCalledTimes(orders);
  desk.userWrote("agent");
  expect(await used()).toBe(id);
  desk.handlers().browserTake(id);
  for (const key of ["g", "o", "\r"]) desk.userTyped("agent", key);
  expect(await used()).toBe(id);
  expect(order.mock.calls.length).toBeGreaterThan(orders + 2);
});

describe("Enter in a terminal", () => {
  /** Whether the agent has the browser again after the user has taken it and typed this. */
  const freed = async (...typed: string[]) => {
    desk.handlers().browserTake(await used());
    const before = order.mock.calls.length;
    for (const data of typed) desk.userTyped("agent", data);
    await used();
    return order.mock.calls.length > before;
  };

  it("sends a message only after a text", async () => {
    expect(await freed("\r")).toBe(false);
    // The number of an answer, keys without a sign, and what the terminal reports by itself.
    expect(await freed("2", "\r")).toBe(false);
    expect(await freed("\u001b[B", "\u001bOB", "\u001b[<0;10;5M", "\u001b]11;rgb:1/2/3\u001b\\", "\u007f", "\r")).toBe(
      false,
    );
    desk.userWrote("agent");
    expect(await freed("\u001b[200~look at it\rand go on\u001b[201~", "\r")).toBe(true);
    expect(await freed("go on\r")).toBe(true);
    expect(await freed("1. look\r")).toBe(true);
  });

  it("does not take several answers or a deleted text for a message", async () => {
    for (const typed of [
      ["1", "1", "2", "\r"],
      ["a", "\u007f", "\r"],
      ["ab c", "\u0017", "\u001b\u007f", "\r"],
      ["ab c", "\b", "\b", "\r"],
      ["ab", "\u0003", "\r"],
      ["ab", "\u0015", "1", "\r"],
      ["y", "\r"],
      ["ab", "\u0001", "\u000b", "\r"],
      ["ab", "\u001b[D", "\u001b[3~", "\r"],
      ["ab", "\u001b", "\u001b", "\r"],
    ]) {
      expect(await freed(...typed), JSON.stringify(typed)).toBe(false);
    }
    expect(await freed("abc", "\u007f", "\r")).toBe(true);
    // Esc alone closes a list and leaves the text.
    expect(await freed("ab", "\u001b", "c", "\u001b", "\r")).toBe(true);
  });

  it("answers the agent that asks something", async () => {
    const id = await used();
    desk.handlers().browserTake(id);
    const before = order.mock.calls.length;
    desk.tabState("agent", "attention");
    desk.userTyped("agent", "y");
    desk.userTyped("agent", "yes\r");
    desk.tabState("agent", "working");
    desk.userTyped("agent", "\r");
    await used();
    expect(order).toHaveBeenCalledTimes(before);
    desk.userTyped("agent", "go on\r");
    await used();
    expect(order.mock.calls.length).toBeGreaterThan(before);
  });
});

it("stops an action in the page when the user takes it", async () => {
  await used();
  order.mockImplementationOnce(() => undefined);
  const waiting = used();
  await vi.waitFor(() => expect(desk.handlers().browserAgents().driven).toHaveLength(1));
  await vi.waitFor(() => expect(order.mock.results.length).toBeGreaterThan(2));
  const [{ id, tabId }] = order.mock.calls.at(-1) ?? [{} as Order];
  desk.handlers().browserTake(tabId);
  await waiting;
  expect(events.cancel).toHaveBeenCalledWith(id);
});

it("tells once that Codex in a terminal has no browser because of a path, and still gives it to chats", () => {
  const paths = { program: "C:\\O'Brien\\ADE.exe", script: "C:\\bridge.cjs", run: join(here.root, "run") };
  desk = new BrowserDesk(here.store, paths, events);
  const terminal = (id: string, agent?: object) =>
    ({ id, projectId: "p", kind: "terminal", title: id, shell: "powershell", ...(agent && { agent }) }) as Tab;
  here.store.update((state) => {
    state.tabs.push(terminal("shell"), terminal("one", { provider: "codex" }), terminal("two", { provider: "codex" }));
  });
  desk.prepareTerminal("shell", "powershell");
  expect(events.tell).not.toHaveBeenCalled();
  desk.prepareTerminal("one", "powershell");
  desk.prepareTerminal("two", "powershell");
  expect(events.tell).toHaveBeenCalledTimes(1);
  expect(desk.accessFor("agent")?.codexOptions[0]).toContain(String.raw`command="C:\\O'Brien\\ADE.exe"`);
});

it("does without the browser for agents when the user has turned it off, and brings it back", () => {
  const file = join(here.root, "run", "agent", "win", "browser.json");
  desk.prepareTerminal("agent", "powershell");
  expect(existsSync(file)).toBe(true);
  expect(desk.accessFor("agent")?.codexOptions[0]).toContain("mcp_servers.ade-browser=");
  here.store.update((state) => (state.settings.agentBrowser = false));
  desk.settingsChanged();
  expect(existsSync(file)).toBe(false);
  expect(desk.accessFor("agent")).toBeUndefined();
  here.store.update((state) => (state.settings.agentBrowser = true));
  desk.settingsChanged();
  expect(existsSync(file)).toBe(true);
});
