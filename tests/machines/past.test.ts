import { beforeEach, describe, expect, it } from "vitest";
import type { Reply } from "../../src/main/ipc/dispatch";
import { MachineProjects } from "../../src/main/machines/projects";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AppState, Project } from "../../src/shared/types";

/** Saved conversations of the servers `a` and `b` beside those of this computer. */

const project = (id: string, env: Project["env"]): Project => ({
  ...{ id, name: id, path: "/p", env, color: "#112233", provider: "claude", accounts: {} },
  ...{ commands: [], allowedSites: [] },
});
const session = (sessionId: string, more: object = {}) => ({
  ...{ env: "linux", provider: "claude", sessionId, title: sessionId, updatedAt: 1, folder: "/p", isArchived: false },
  ...more,
});
const ref = (sessionId: string, env = "ssh:a") => ({ env, provider: "claude", sessionId });

const own = {
  ...{ open: true, searched: [], skippedSystems: [], newPlaces: {}, groups: [], tabs: [], accounts: [], limits: {} },
  ...{ activeProjectId: "o", activeTabs: {}, window: { width: 1, height: 1, maximized: false }, agentChoices: {} },
  pastUses: [{ sessionId: "mine", view: "chat" }],
  chains: [{ sessionId: "mine", before: [] }],
  settings: {
    ...DEFAULT_SETTINGS,
    machines: ["a", "b"].map((id) => ({ id, name: id.toUpperCase(), address: id, login: "auto" })),
  },
  projects: [project("o", "win"), project("p", "ssh:a"), project("q", "ssh:b")],
} as AppState;
const there = (id: string, more: object = {}) => ({
  projects: [project(id, "linux")],
  tabs: [],
  activeTabs: {},
  ...more,
});

const calls: [string, string, ...unknown[]][] = [];
let answer: (method: string, where: string) => unknown;
let shown: AppState;
let machines: MachineProjects;
const said = (reply: Reply) => (reply.ok ? reply.value : reply.error);
const call = async (method: string, ...args: unknown[]) => said(await machines.call(method, args));
const replyFrom = (where: string, method: string, args: unknown[]): Promise<Reply> => {
  calls.push([where, method, ...args]);
  const value = answer(method, where);
  return Promise.resolve(value instanceof Error ? { ok: false, error: value.message } : { ok: true, value });
};

beforeEach(() => {
  answer = () => undefined;
  const show = () => {
    shown = machines.follow(structuredClone(own));
  };
  machines = new MachineProjects({
    own: (method, args) => replyFrom("own", method, args),
    there: replyFrom,
    tell: () => undefined,
    changed: show,
    receive: () => undefined,
  });
  show();
  machines.receive("a", "state", there("p"));
  machines.receive("b", "state", there("q"));
  calls.length = 0;
});

describe("the conversations of a server", () => {
  it("come with its name, and only its own projects count as theirs", async () => {
    const sessions = [session("one", { projectId: "p" }), session("two", { projectId: "o" }), session("three"), "bad"];
    answer = () => ({ sessions, isWhole: true });
    const found = await call("listSessions", { env: "ssh:a" }, "claude", true);
    expect(calls).toEqual([["a", "listSessions", { env: "linux" }, "claude", true]]);
    expect(found).toEqual({
      isWhole: true,
      sessions: [
        { ...session("one"), env: "ssh:a", projectId: "p" },
        { ...session("two"), env: "ssh:a" },
        { ...session("three"), env: "ssh:a" },
      ],
    });
    await call("listSessions", { projectId: "q" }, "claude", false);
    expect(calls.at(-1)).toEqual(["b", "listSessions", { projectId: "q" }, "claude", false]);
  });

  it("that were found before are asked for there, and those of this computer here", async () => {
    answer = () => [{ env: "linux", provider: "claude", at: 5, sessions: [session("one")] }];
    expect(await call("keptSessions", "ssh:a")).toEqual([
      { env: "ssh:a", provider: "claude", at: 5, sessions: [{ ...session("one"), env: "ssh:a" }] },
    ]);
    await call("keptSessions");
    await call("keptSessions", "wsl:x");
    expect(calls).toEqual([
      ["a", "keptSessions", "linux"],
      ["own", "keptSessions"],
      ["own", "keptSessions", "wsl:x"],
    ]);
  });

  it("are searched in one computer after the other, as the page asks", async () => {
    answer = () => [{ ...ref("one", "linux"), count: 2, quote: "linux", isMine: true }];
    expect(await call("findTexts", "linux", "ssh:a")).toEqual([
      { ...ref("one"), count: 2, quote: "linux", isMine: true },
    ]);
    await call("findTexts", "linux");
    expect(calls).toEqual([
      ["a", "findTexts", "linux", "linux"],
      ["own", "findTexts", "linux"],
    ]);
  });

  it("are changed where they are", async () => {
    answer = () => [{ sessionId: "old", reason: "no" }];
    expect(await call("deleteSession", ref("one"), [ref("old")])).toEqual([{ sessionId: "old", reason: "no" }]);
    await call("renameSession", ref("one", "ssh:b"), "new");
    await call("archiveSession", ref("one", "win"), true);
    await call("goneFolders", "ssh:a", ["/p"]);
    expect(calls).toEqual([
      ["a", "deleteSession", ref("one", "linux"), [ref("old", "linux")]],
      ["b", "renameSession", ref("one", "linux"), "new"],
      ["own", "archiveSession", ref("one", "win"), true],
      ["a", "goneFolders", "linux", ["/p"]],
    ]);
  });

  it("bring what the server knows of closed ones, and nothing of it counts for this computer", () => {
    const uses = [{ sessionId: "one", view: "terminal" }, { sessionId: "mine", view: "terminal" }, { view: "chat" }];
    const chains = [{ sessionId: "one", before: [{ provider: "claude", sessionId: "zero" }] }, { sessionId: "mine" }];
    machines.receive("a", "state", there("p", { pastUses: uses, chains }));
    const ofServer = (one: object) => ({ ...one, server: "a" });
    expect(shown.pastUses).toEqual([...own.pastUses, ...uses.slice(0, 2).map(ofServer)]);
    expect(shown.chains).toEqual([...own.chains, ofServer(chains[0])]);
    machines.gone("a");
    expect(shown.pastUses).toEqual(own.pastUses);
  });
});

describe("a look into a conversation", () => {
  it("goes on where it has begun, and its end needs no connection", async () => {
    answer = () => ({ items: [], hasEarlier: true });
    await call("lookInto", "1", { ...ref("one"), folder: "/p" });
    await call("lookInto", "2", { ...ref("two", "win"), folder: "C:\\p" });
    await call("lookEarlier", "1");
    await call("lookEarlier", "2");
    expect(calls).toEqual([
      ["a", "lookInto", "1", { ...ref("one", "linux"), folder: "/p" }],
      ["own", "lookInto", "2", { ...ref("two", "win"), folder: "C:\\p" }],
      ["a", "lookEarlier", "1"],
      ["own", "lookEarlier", "2"],
    ]);
    machines.gone("a");
    answer = () => new Error("A is not connected.");
    expect(await call("lookEarlier", "1")).toBe("A is not connected.");
    calls.length = 0;
    expect(await call("lookAway", "1")).toBeUndefined();
    expect(calls).toEqual([]);
  });
});

describe("the work of a conversation", () => {
  it("can be handed over within a server, and given up there", async () => {
    answer = () => ({ id: "t", projectId: "p", kind: "chat", title: "t", provider: "codex" });
    const past = { ...ref("one"), projectId: "p", folder: "/p", title: "one" };
    expect(await call("handOver", past, { projectId: "p", provider: "codex" }, {})).toMatchObject({ id: "t" });
    expect(calls[0]).toEqual([
      ...["a", "handOver"],
      { ...past, env: "linux" },
      { projectId: "p", provider: "codex" },
      {},
    ]);
    await call("stopHandOver", "one");
    expect(calls.at(-1)).toEqual(["a", "stopHandOver", "one"]);
  });

  it("goes to no other computer", async () => {
    const past = (env: string) => ({ ...ref("one", env), folder: "/p", title: "one" });
    for (const [env, projectId] of [
      ["ssh:a", "o"],
      ["ssh:a", "q"],
      ["win", "p"],
    ]) {
      const reply = await call("handOver", past(env), { projectId, provider: "codex" }, {});
      expect(reply).toBe("A conversation can be handed over only to a project on the same computer.");
    }
    expect(calls).toEqual([]);
  });
});

describe("what every computer has a part of", () => {
  it("is stopped everywhere, or in one", async () => {
    await call("stopListing");
    await call("stopListing", "ssh:b");
    expect(calls.map(([where, method]) => `${where} ${method}`)).toEqual([
      ...["own stopListing", "a stopListing", "b stopListing"],
      "b stopListing",
    ]);
  });

  it("is added up, and one that is silent spoils nothing", async () => {
    answer = (_method, where) => ({ own: 5, a: 7 })[where] ?? new Error("lost");
    expect(await call("textsSize")).toBe(12);
  });

  it("is told when it has not worked on one of them", async () => {
    answer = (_method, where) => (where === "b" ? new Error("full") : undefined);
    expect(await call("clearTexts")).toBe("full");
    expect(calls).toHaveLength(3);
  });
});
