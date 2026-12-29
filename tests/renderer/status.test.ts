import { beforeEach, describe, expect, it, vi } from "vitest";

const { calls, told } = vi.hoisted(() => {
  const calls: unknown[][] = [];
  const listeners: [event: string, listener: (payload: unknown) => void][] = [];
  const told = {
    answers: {} as Record<string, unknown>,
    send: (event: string, payload: unknown) => {
      for (const [name, listener] of listeners) if (name === event) listener(payload);
    },
  };
  const invoke = async (...args: unknown[]) => {
    calls.push(args);
    return told.answers[String(args[0])];
  };
  const on = (event: string, listener: (payload: unknown) => void) => listeners.push([event, listener]);
  vi.stubGlobal("window", { ade: { invoke, on } });
  vi.stubGlobal("document", { documentElement: {} });
  return { calls, told };
});

import { connectBrowser, useBrowser } from "../../src/renderer/browser/store";
import { connectState, useView } from "../../src/renderer/state";
import { agentsIn, goToNext, nextOf } from "../../src/renderer/status/agents";
import { caretIn, lineEndsOf } from "../../src/renderer/status/facts";
import { clock, connectTurns, turnAfter, useTurns } from "../../src/renderer/status/turns";
import type { AppState, Tab, TabState } from "../../src/shared/types";

const chat = (id: string, projectId = "p"): Tab => ({ id, projectId, title: id, kind: "chat", provider: "claude" });
const shell = (id: string, projectId = "p"): Tab => ({ id, projectId, title: id, kind: "terminal", shell: "cmd" });
const appWith = (tabs: Tab[]) =>
  ({
    projects: [{ id: "p" }, { id: "q" }],
    tabs,
    activeProjectId: "p",
    activeTabs: { p: "a" },
    settings: { language: "en" },
  }) as unknown as AppState;

beforeEach(() => {
  calls.length = 0;
});

describe("the time of the work", () => {
  it("goes on while the agent asks something, and stays when the work is over", () => {
    const begun = turnAfter(undefined, "idle", "working", 1000);
    expect(begun).toEqual({ began: 1000 });
    expect(turnAfter(begun, "working", "attention", 2000)).toBe(begun);
    expect(turnAfter(begun, "attention", "working", 3000)).toBe(begun);
    const over = turnAfter(begun, "working", "idle", 6000);
    expect(over).toEqual({ began: 1000, tookMs: 5000 });
    expect(turnAfter(over, "idle", "exited", 9000)).toBe(over);
    expect(turnAfter(over, "idle", "working", 9500)).toEqual({ began: 9500 });
  });

  it("is not known for work that had begun before", () => {
    expect(turnAfter(undefined, "working", "attention", 1000)).toBeUndefined();
    expect(turnAfter(undefined, "working", "idle", 1000)).toBeUndefined();
  });

  it("follows the changes of the tabs, but not the first states the window gets", async () => {
    told.answers = { getState: appWith([chat("a")]), getTabStates: { a: "working" } };
    connectTurns();
    connectState();
    // The core may tell its state before it has answered.
    told.send("state", appWith([chat("a")]));
    await vi.waitFor(() => expect(useView.getState().tabStates).toEqual({ a: "working" }));
    expect(useTurns.getState().a).toBeUndefined();
    told.send("tabState", { tabId: "a", state: "idle" });
    expect(useTurns.getState().a).toBeUndefined();
    told.send("tabState", { tabId: "a", state: "working" });
    expect(useTurns.getState().a).toEqual({ began: expect.any(Number) });
    told.send("tabState", { tabId: "a", state: "idle" });
    expect(useTurns.getState().a?.tookMs).toBeGreaterThanOrEqual(0);
    // A turn that was cut off as its project was put aside: later it must not count the time of the rest.
    told.send("tabState", { tabId: "a", state: "working" });
    told.send("state", { ...appWith([chat("a")]), projects: [{ id: "p", inactive: true }] });
    expect(useTurns.getState()).toEqual({});
    expect(useView.getState().tabStates).toEqual({});
    told.send("state", appWith([chat("a")]));
  });

  it("is written as on a clock", () => {
    expect([-5, 999, 65_000, 3_725_000].map(clock)).toEqual(["0:00", "0:00", "1:05", "1:02:05"]);
  });
});

it("forgets what a page has told when its tab is closed or rests with its project", () => {
  told.answers.browserAgents = { driven: [], requests: [] };
  connectBrowser();
  const tabs = [chat("a"), chat("b", "q")];
  told.send("state", appWith(tabs));
  for (const tabId of ["a", "b"]) told.send("browserState", { tabId, url: "http://localhost/", error: "refused" });
  const known = () => Object.keys(useBrowser.getState().states);
  told.send("state", appWith(tabs));
  expect(known()).toEqual(["a", "b"]);
  told.send("state", { ...appWith(tabs), projects: [{ id: "p" }, { id: "q", inactive: true }] });
  expect(known()).toEqual(["a"]);
  told.send("state", appWith([]));
  expect(known()).toEqual([]);
});

describe("agents of all projects", () => {
  const tabs = [chat("a"), chat("b", "q"), shell("server"), chat("c")];
  const tabStates: Record<string, TabState> = { a: "working", b: "working", server: "working", c: "attention" };

  it("are counted without plain commands", () => {
    const app = appWith(tabs);
    expect(agentsIn({ app, tabStates }, "working").map(({ id }) => id)).toEqual(["a", "b"]);
    expect(agentsIn({ app, tabStates }, "attention").map(({ id }) => id)).toEqual(["c"]);
    expect(agentsIn({ app: null, tabStates }, "working")).toEqual([]);
  });

  it("are gone through one after the other", () => {
    const [a, b] = tabs;
    expect(nextOf([a, b], "a")).toBe(b);
    expect(nextOf([a, b], "b")).toBe(a);
    expect(nextOf([a, b], "other")).toBe(a);
    expect(nextOf([], "a")).toBeUndefined();
  });

  it("are opened in their project", () => {
    useView.setState({ app: appWith(tabs), tabStates });
    goToNext("working");
    expect(calls).toEqual([["setActiveTab", "q", "b"]]);
  });

  it("are opened in their pane", () => {
    const pane: Tab = { ...shell("pane"), kind: "terminal", shell: "cmd", paneOf: "a", agent: { provider: "claude" } };
    useView.setState({ app: appWith([shell("a"), pane]), tabStates: { pane: "attention" } });
    goToNext("attention");
    expect(calls).toEqual([["setActiveTab", "p", "pane"]]);
  });

  it("are all reached when several of them are in one split tab", () => {
    const agent = { provider: "claude" } as const;
    const root = (activePane?: string): Tab => ({
      ...{ id: "a", projectId: "p", title: "a", kind: "terminal", shell: "cmd", agent, activePane },
      panes: { side: "right", share: 0.5, first: "a", second: "pane" },
    });
    const pane: Tab = { id: "pane", projectId: "p", title: "", kind: "terminal", shell: "cmd", agent, paneOf: "a" };
    const states: Record<string, TabState> = { a: "working", pane: "working", b: "working" };
    const from = (shown: string, activePane?: string) => {
      calls.length = 0;
      const app = { ...appWith([root(activePane), pane, chat("b")]), activeTabs: { p: shown } };
      useView.setState({ app, tabStates: states });
      goToNext("working");
      return calls.map(([method, ...args]) => `${method} ${args.at(-1)}`);
    };
    expect(from("a")).toEqual(["setActiveTab pane"]);
    expect(from("a", "pane")).toEqual(["setActiveTab b"]);
    expect(from("b", "pane")).toEqual(["setActiveTab a", "setActivePane a"]);
  });
});

describe("the open file", () => {
  it("has the ends of its lines named", () => {
    expect(["", "one", "a\nb\n", "a\r\nb\r\n", "a\r\nb\n"].map(lineEndsOf)).toEqual([
      null,
      null,
      "LF",
      "CRLF",
      "CRLF + LF",
    ]);
  });

  it("has the caret counted from one", () => {
    expect(caretIn("", 0, 0, 0)).toEqual({ row: 1, column: 1, selected: 0 });
    expect(caretIn("ab\ncd", 3, 3, 3)).toEqual({ row: 2, column: 1, selected: 0 });
    expect(caretIn("ab\ncd", 1, 5, 5)).toEqual({ row: 2, column: 3, selected: 4 });
    expect(caretIn("ab\ncd", 1, 5, 1)).toEqual({ row: 1, column: 2, selected: 4 });
  });
});
