import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedSession, SystemInfo } from "../../src/shared/api";
import type { AppState, EnvId, Project, ProviderId } from "../../src/shared/types";

/** The core: each search waits until the test answers it. */
const core = vi.hoisted(() => ({
  systems: [] as object[],
  /** WSL may take its time to name its systems. */
  waits: Promise.resolve(),
  kept: [] as object[],
  /** On a server. */
  keptThere: [] as object[],
  texts: async (): Promise<object> => ({ left: 0, total: 0 }),
  calls: [] as unknown[][],
  searches: [] as { name: string; answer(value: unknown): void; fail(error: Error): void }[],
}));
vi.stubGlobal("window", {
  ...{ setTimeout: () => 1, clearTimeout: () => undefined, matchMedia: () => ({ matches: true }) },
  ade: {
    host: "win",
    on: () => undefined,
    invoke: async (method: string, ...args: unknown[]) => {
      core.calls.push([method, ...args]);
      if (method === "listSystems") return core.waits.then(() => core.systems);
      if (method === "keptSessions") return args[0] ? core.keptThere : core.kept;
      if (method === "readTexts") return core.texts();
      if (method !== "listSessions") return undefined;
      const [where, provider] = args as [{ env?: string; projectId?: string }, string];
      return new Promise((answer, fail) => {
        core.searches.push({
          name: `${where.env ?? where.projectId} ${provider}`,
          ...{ answer, fail },
        });
      });
    },
  },
});
const { dataTime, isRunning, Listing, providersOf, searchState, sessionsOf, systemState } = await import(
  "../../src/renderer/listing"
);
type Found = import("../../src/renderer/listing").Found;

const LINUX: EnvId = "wsl:Ubuntu";
const OLD: EnvId = "wsl:Old";
const session = (sessionId: string, env: EnvId = "win", more: Partial<SavedSession> = {}): SavedSession => ({
  ...{ env, provider: "claude", sessionId, title: sessionId, folder: "", isArchived: false, updatedAt: 1, ...more },
});
let found: Found;
let listing: InstanceType<typeof Listing>;
const titles = () => sessionsOf(found).map(({ title }) => title);
const names = () => core.searches.map(({ name }) => name);
const state = (env: EnvId) => systemState(found, env);
const stops = () => core.calls.filter(([method]) => method === "stopListing");
/** Answers the oldest search of this name. */
async function answer(name: string, sessions: SavedSession[] | Error, isWhole = true, isStopped?: boolean) {
  const [search] = core.searches.splice(names().indexOf(name), 1);
  if (sessions instanceof Error) search.fail(sessions);
  else search.answer({ sessions, isWhole, isStopped });
  await new Promise((done) => setTimeout(done));
}
async function open(more: Partial<ConstructorParameters<typeof Listing>[0]> = {}): Promise<void> {
  listing = new Listing({ providers: ["claude"], skipped: [], servers: [], ...more }, (now) => {
    found = now;
  });
  await listing.open();
}

beforeEach(() => {
  core.systems = [
    { env: "win", isRunning: true },
    { env: LINUX, isRunning: true },
    { env: OLD, isRunning: false },
  ] satisfies SystemInfo[];
  core.kept = [];
  core.keptThere = [];
  core.texts = async () => ({ left: 0, total: 0 });
  core.waits = Promise.resolve();
  core.calls.length = 0;
  core.searches.length = 0;
});
afterEach(() => listing.close());

it("looks into Windows and all running systems, and starts another only when it is told to", async () => {
  await open();
  expect(names()).toEqual(["win claude", `${LINUX} claude`]);
  expect([state("win"), state(LINUX), state(OLD)]).toEqual(["reading", "reading", "stopped"]);
  await answer("win claude", [session("a")]);
  await answer(`${LINUX} claude`, [session("b", LINUX, { updatedAt: 2 })]);
  expect([state("win"), state(LINUX)]).toEqual(["done", "done"]);
  expect(titles()).toEqual(["b", "a"]);
  listing.start(OLD);
  expect(names()).toEqual([`${OLD} claude`]);
  expect(state(OLD)).toBe("reading");
});

it("shows what was found before until it is read again, also of a system that is not running", async () => {
  core.kept = [
    { env: "win", provider: "claude", at: 100, sessions: [session("before"), session("deleted")] },
    { env: OLD, provider: "claude", at: 50, sessions: [session("far", OLD)] },
  ];
  await open();
  expect(titles().sort()).toEqual(["before", "deleted", "far"]);
  expect([dataTime(found, "win"), dataTime(found, OLD), dataTime(found, LINUX)]).toEqual([100, 50, undefined]);
  await answer("win claude", [session("before"), session("new")]);
  expect(titles().sort()).toEqual(["before", "far", "new"]);
  expect(dataTime(found, "win")).toBeUndefined();
  expect(dataTime(found, OLD)).toBe(50);
});

it("keeps what was found at a pause and reads the rest afterwards", async () => {
  await open();
  await answer("win claude", [session("a")]);
  listing.pause();
  expect([state("win"), state(LINUX)]).toEqual(["done", "paused"]);
  expect(stops()).toHaveLength(1);
  // The core returns what it has got until then.
  await answer(`${LINUX} claude`, [session("part", LINUX)], false);
  expect(state(LINUX)).toBe("paused");
  expect(titles().sort()).toEqual(["a", "part"]);
  listing.goOn();
  expect(names()).toEqual([`${LINUX} claude`]);
  await answer(`${LINUX} claude`, [session("part", LINUX), session("rest", LINUX)]);
  expect(state(LINUX)).toBe("done");
  expect(titles().sort()).toEqual(["a", "part", "rest"]);
});

it("does not take the late answer of a stopped search for that of the new one", async () => {
  await open();
  listing.pause();
  listing.goOn();
  expect(names()).toEqual(["win claude", `${LINUX} claude`, "win claude", `${LINUX} claude`]);
  await answer("win claude", [session("half")], false);
  expect([state("win"), titles()]).toEqual(["reading", []]);
  await answer("win claude", [session("half"), session("all")]);
  expect([state("win"), titles()]).toEqual(["done", ["half", "all"]]);
});

it("finds no more systems during a pause than it reads after it", async () => {
  listing = new Listing({ providers: ["claude"], skipped: [], servers: [] }, (now) => {
    found = now;
  });
  const opening = listing.open();
  listing.pause();
  await opening;
  expect(names()).toEqual(["win claude"]);
  expect(state(LINUX)).toBe("paused");
  listing.goOn();
  expect(names()).toEqual(["win claude", "win claude", `${LINUX} claude`]);
});

it("leaves out a system the user does not want, and remembers it", async () => {
  await open({ skipped: [LINUX] });
  expect(names()).toEqual(["win claude"]);
  expect(state(LINUX)).toBe("skipped");
  await answer("win claude", [session("a")]);
  listing.choose("win", false);
  expect([state("win"), titles()]).toEqual(["skipped", []]);
  listing.choose(LINUX, true);
  expect(names()).toEqual([`${LINUX} claude`]);
  // A search that nobody waits for any more is stopped; what is known comes back at once.
  listing.choose(LINUX, false);
  expect(stops().at(-1)).toEqual(["stopListing", LINUX]);
  listing.choose("win", true);
  expect([state("win"), titles()]).toEqual(["done", ["a"]]);
  const kept = core.calls.filter(([method]) => method === "skipSystem");
  expect(kept.map(([, ...asked]) => asked)).toEqual([
    ["win", true],
    [LINUX, false],
    [LINUX, true],
    ["win", false],
  ]);
});

it("tells what has failed, and tries it again when the user wants a new search", async () => {
  await open({ providers: ["claude", "codex"] });
  await answer("win codex", new Error("Codex is missing"));
  await answer("win claude", [session("a")]);
  expect(state("win")).toBe("failed");
  expect(found.parts.find(({ problem }) => problem)?.problem).toBe("Codex is missing");
  expect(titles()).toEqual(["a"]);
  core.searches.length = 0;
  await listing.refresh();
  expect(names().slice(0, 2)).toEqual(["win claude", "win codex"]);
  expect(titles()).toEqual(["a"]);
});

it("begins anew also with what is being read when the user wants a new search", async () => {
  await open();
  await listing.refresh();
  expect(stops()).toHaveLength(1);
  expect(names()).toEqual(["win claude", `${LINUX} claude`, "win claude", `${LINUX} claude`]);
  await answer("win claude", [session("old")], false);
  expect([state("win"), titles()]).toEqual(["reading", []]);
  await answer("win claude", [session("new")]);
  expect([state("win"), titles()]).toEqual(["done", ["new"]]);
});

it("shows that a system has ended meanwhile, and starts it only when it is told to", async () => {
  await open();
  await answer("win claude", []);
  await answer(`${LINUX} claude`, [session("b", LINUX)]);
  await listing.refresh();
  // The core has found it stopped, whatever was known before.
  await answer(`${LINUX} claude`, [], false, true);
  expect([state(LINUX), titles()]).toEqual(["stopped", ["b"]]);
  // What was read before is old now.
  expect(dataTime(found, LINUX)).toBeGreaterThan(Date.now() - 60_000);
  expect(sessionsOf(found)[0].isOld).toBe(true);
  listing.goOn();
  expect(names()).toEqual(["win claude"]);
  const mayStart = () => core.calls.filter(([method]) => method === "listSessions").at(-1)?.[3];
  expect(mayStart()).toBe(false);
  listing.start(LINUX);
  expect(mayStart()).toBe(true);
  // Nothing else may be asked of it before it runs.
  expect([state(LINUX), isRunning(found, LINUX)]).toEqual(["reading", false]);
  await answer(`${LINUX} claude`, [session("b", LINUX)]);
  expect([state(LINUX), isRunning(found, LINUX)]).toEqual(["done", true]);
  expect([dataTime(found, LINUX), sessionsOf(found)[0].isOld]).toEqual([undefined, undefined]);
});

it("shows what is kept before WSL has named its systems, and goes on looking", async () => {
  core.kept = [{ env: LINUX, provider: "claude", at: 7, sessions: [session("far", LINUX)] }];
  let named: () => void = () => undefined;
  core.waits = new Promise((done) => {
    named = done;
  });
  const opening = open({ skipped: ["win"] });
  await vi.waitFor(() => expect(titles()).toEqual(["far"]));
  expect([found.isLooking, state(LINUX)]).toEqual([true, "waiting"]);
  expect(names()).toEqual([]);
  named();
  await opening;
  expect([found.isLooking, state(LINUX)]).toEqual([false, "reading"]);
  expect(found.systems).toEqual(core.systems);
});

it("does not bring back what the user changes during a search", async () => {
  core.kept = [{ env: "win", provider: "claude", at: 7, sessions: [session("a"), session("b"), session("c")] }];
  await open();
  listing.change(session("a"), null);
  listing.change(session("b"), { title: "named" });
  expect(titles()).toEqual(["named", "c"]);
  listing.pause();
  await answer("win claude", [session("a"), session("b")], false);
  expect(titles().sort()).toEqual(["c", "named"]);
  listing.goOn();
  listing.change(session("c"), { isArchived: true });
  await answer("win claude", [session("b", "win", { title: "named" }), session("c")]);
  expect(sessionsOf(found).map(({ title, isArchived }) => [title, isArchived])).toEqual([
    ["named", false],
    ["c", true],
  ]);
});

it("reads the texts of what it has found, under the same pause", async () => {
  const progress: ((value: object) => void)[] = [];
  core.texts = () =>
    new Promise((resolve) => {
      progress.push(resolve);
    });
  const tell = async (left: number) => {
    progress.shift()?.({ left, total: 10 });
    await new Promise((done) => setTimeout(done));
  };
  const asked = () => core.calls.filter(([method]) => method === "readTexts").length;
  await open({ skipped: [LINUX] });
  expect(asked()).toBe(0);
  await answer("win claude", [session("a")]);
  expect(asked()).toBe(1);
  await tell(6);
  expect([state("win"), searchState(found), found.texts.left]).toEqual(["done", "reading", 6]);
  listing.pause();
  expect(stops()).toHaveLength(1);
  await tell(5);
  expect([searchState(found), asked()]).toEqual(["paused", 2]);
  listing.goOn();
  expect(searchState(found)).toBe("reading");
  // One the user turns away from is not read any more, and goes on when it is wanted again.
  listing.choose("win", false);
  await tell(4);
  expect([searchState(found), asked()]).toEqual(["done", 3]);
  listing.choose("win", true);
  expect(asked()).toBe(4);
  await tell(0);
  expect([searchState(found), asked()]).toEqual(["done", 4]);
});

it("shows a change of a conversation at once", async () => {
  await open();
  const copy = session("a", "win", { place: "2" });
  await answer("win claude", [session("a", "win", { place: "1" }), copy, session("b")]);
  listing.change(copy, { title: "named" });
  expect(titles()).toEqual(["named", "named", "b"]);
  listing.change(copy, null);
  expect(sessionsOf(found).map(({ place }) => place)).toEqual(["1", undefined]);
});

it("reads only the system of a project, and of the snapshot only its conversations", async () => {
  const sessions = [session("own", LINUX, { projectId: "p" }), session("other", LINUX)];
  core.kept = [{ env: LINUX, provider: "claude", at: 7, sessions }];
  await open({ project: { id: "p", env: LINUX }, skipped: [LINUX] });
  expect(names()).toEqual(["p claude"]);
  expect(titles()).toEqual(["own"]);
  expect(core.calls.some(([method]) => method === "listSystems")).toBe(false);
});

describe("a server", () => {
  const SERVER: EnvId = "ssh:a";
  const server = (isRunning: boolean): SystemInfo[] => [{ env: SERVER, isRunning }];

  it("is looked into like a system that runs, and what it has kept is shown until then", async () => {
    core.keptThere = [{ env: SERVER, provider: "claude", at: 3, sessions: [session("far", SERVER)] }];
    await open({ servers: server(true) });
    expect(found.systems.map(({ env }) => env)).toEqual(["win", LINUX, OLD, SERVER]);
    expect(names()).toEqual(["win claude", `${SERVER} claude`, `${LINUX} claude`]);
    expect([titles(), dataTime(found, SERVER)]).toEqual([["far"], 3]);
    await answer(`${SERVER} claude`, [session("new", SERVER)]);
    expect([state(SERVER), titles()]).toEqual(["done", ["new"]]);
  });

  it("is not asked while it is not connected, and read anew when it is back", async () => {
    await open({ servers: server(false) });
    expect([state(SERVER), names()]).toEqual(["stopped", ["win claude", `${LINUX} claude`]]);
    listing.takeServers(server(true));
    expect([state(SERVER), names().at(-1)]).toEqual(["reading", `${SERVER} claude`]);
    // The connection is cut, and the search ends with a failure that is no news.
    listing.takeServers(server(false));
    await answer(`${SERVER} claude`, new Error("The connection has ended."));
    expect([state(SERVER), found.parts.some(({ problem }) => problem)]).toEqual(["stopped", false]);
    listing.takeServers(server(true));
    await answer(`${SERVER} claude`, [session("far", SERVER)]);
    expect([state(SERVER), titles()]).toEqual(["done", ["far"]]);
  });

  it("is connected by its arrow", async () => {
    await open({ servers: server(false) });
    listing.start(SERVER);
    expect(state(SERVER)).toBe("reading");
    expect(core.calls.at(-1)).toEqual(["connectMachine", "a"]);
    await vi.waitUntil(() => state(SERVER) === "stopped");
  });

  it("stands for itself in the list of one of its projects", async () => {
    await open({ project: { id: "p", env: SERVER }, servers: [...server(false), { env: "ssh:b", isRunning: true }] });
    expect(found.systems).toEqual(server(false));
    expect([state(SERVER), names()]).toEqual(["stopped", []]);
    listing.takeServers(server(true));
    expect(names()).toEqual(["p claude"]);
  });
});

it("stops with the window and says nothing afterwards", async () => {
  await open();
  listing.close();
  const before = found;
  expect(stops()).toEqual([["stopListing"]]);
  await answer("win claude", [session("a")]);
  expect(found).toBe(before);
});

it("asks every agent, but in a project only those the user has there", () => {
  const account = (env: EnvId, provider: ProviderId) => ({ env, provider });
  const app = {
    accounts: [account("win", "claude"), account("win", "codex"), account(LINUX, "claude")],
    projects: [
      { id: "w", env: "win" },
      { id: "l", env: LINUX },
    ] as Project[],
    settings: { agentsOff: [] as string[] },
  } as AppState;
  expect(providersOf(app, {})).toEqual(["claude", "codex", "opencode"]);
  expect(providersOf(app, { provider: "codex" })).toEqual(["codex"]);
  // Without accounts nobody knows whether the user has it there.
  expect(providersOf(app, { projectId: "w" })).toEqual(["claude", "codex", "opencode"]);
  expect(providersOf(app, { projectId: "l" })).toEqual(["claude", "opencode"]);
  // An agent that was asked for tells itself why it has none.
  expect(providersOf(app, { projectId: "l", provider: "codex" })).toEqual(["codex"]);
  app.settings.agentsOff = ["claude", "opencode"];
  expect([providersOf(app, {}), providersOf(app, { projectId: "l" })]).toEqual([["codex"], []]);
});
