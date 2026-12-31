import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DeskEvents, MachinesDesk } from "../../src/main/machines/desk";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { Machine, MachineState } from "../../src/shared/machines";
import type { AppState, Project } from "../../src/shared/types";
import { Ssh } from "./stand-in";

const { connections, connect } = vi.hoisted(() => ({ connections: [] as Ssh[], connect: vi.fn() }));
vi.mock("../../src/main/env/ssh", () => ({
  findSsh: () => "ssh",
  keyProblem: async () => undefined,
  freePort: async () => 40_000,
  configuredHosts: async () => [],
  connectSsh: connect,
}));

const root = mkdtempSync(join(tmpdir(), "ade-desk-"));
const archive = join(root, "machine.tar.gz");
writeFileSync(archive, "the core");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const box: Machine = { id: "m", name: "Box", address: "box", login: "auto" };
const project: Project = {
  ...{ id: "p", name: "p", path: "/p", env: "linux", color: "#112233", provider: "claude" },
  ...{ accounts: {}, commands: [], allowedSites: [] },
};
const there = {
  projects: [project],
  tabs: [{ id: "t", projectId: "p", kind: "file", title: "a", path: "a" }],
  activeTabs: {},
};

/** The own core with its list of projects, which has that of the server from an earlier start. */
let own: AppState;
let shown: AppState;
let states: MachineState[] = [];
let desk: MachinesDesk;
const receive = vi.fn<DeskEvents["receive"]>();
const pages = { perform: vi.fn(), cancel: vi.fn(), release: vi.fn(), changed: vi.fn() };
const show = () => {
  shown = desk.follow(own);
};
const change = (settings: Partial<AppState["settings"]>) => {
  own = { ...own, settings: { ...own.settings, ...settings } };
};
const connection = (count: number) =>
  vi.waitUntil(() => connections.length === count && (connections.at(-1) as Ssh), { timeout: 3000, interval: 1 });
const stage = (wanted: string) => vi.waitUntil(() => states[0]?.stage === wanted, { timeout: 3000, interval: 1 });

beforeEach(() => {
  vi.clearAllMocks();
  connections.length = 0;
  states = [];
  connect.mockImplementation((_program, _way, _line, ask) => {
    connections.push(new Ssh(ask !== undefined));
    return connections.at(-1);
  });
  own = {
    ...{ projects: [{ ...project, env: "ssh:m" }], tabs: [], activeTabs: {}, activeProjectId: "p", newPlaces: {} },
    ...{ accounts: [], limits: {}, agentChoices: {}, pastUses: [], chains: [] },
    settings: { ...DEFAULT_SETTINGS, machines: [box] },
  } as unknown as AppState;
  const mine = new MachinesDesk(
    { dataDir: root, archive, askScript: "ask.cjs", data: "data", load: () => Promise.reject(new Error("no")) },
    {
      // The connections of the test before may still be on their way out.
      states: (all) => {
        if (desk === mine) states = all;
      },
      questions: () => undefined,
      receive,
      changed: () => desk === mine && show(),
      own: async (method) => ({ ok: true, value: method === "getState" ? own : null }),
      tell: () => undefined,
      pages,
      hangs: async () => "end",
    },
  );
  desk = mine;
});
afterEach(() => desk.close());

describe("the servers of the settings", () => {
  it("are joined by themselves if they have projects, and nobody is asked", async () => {
    change({ machines: [box, { ...box, id: "other", name: "Other" }] });
    show();
    expect(shown.away).toEqual(["m"]);
    const ssh = await connection(1);
    expect(ssh.mayAsk).toBe(false);
    ssh.ready(true, there);
    await stage("online");
    expect(states).toHaveLength(1);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["t"]);
    expect(shown.away).toEqual([]);
  });

  it("keep their tabs through a cut, and lose them when the app gives up", async () => {
    show();
    (await connection(1)).ready(true, there);
    await stage("online");
    connections[0]?.end(255);
    await stage("waiting");
    expect(shown.tabs.map(({ id }) => id)).toEqual(["t"]);
    expect(shown.parted).toEqual(["m"]);
    const second = await connection(2);
    expect(shown.parted).toEqual(["m"]);
    second.ready(true, there);
    await stage("online");
    expect(shown.parted).toEqual([]);
    second.say({ over: "taken" });
    second.end(0);
    await stage("taken");
    expect(shown.tabs).toEqual([]);
    expect(shown.away).toEqual(["m"]);
  });

  it("are left when they go from the list or are reached in another way, but not for another name", async () => {
    show();
    const first = await connection(1);
    first.ready(true, there);
    await stage("online");
    change({ machines: [{ ...box, name: "New name" }] });
    show();
    expect(states[0]?.stage).toBe("online");
    change({ machines: [{ ...box, address: "elsewhere" }] });
    show();
    expect(states).toEqual([]);
    expect(shown.tabs).toEqual([]);
    expect(shown.away).toEqual(["m"]);
  });

  it("are not disturbed by the late end of the connection they had before", async () => {
    show();
    const first = await connection(1);
    first.ready(true, there);
    await stage("online");
    // It has been silent, so it does not end at once.
    first.stdin.removeAllListeners("finish");
    change({ machines: [{ ...box, address: "elsewhere" }] });
    await desk.handlers().connectMachine("m");
    const second = await connection(2);
    second.ready(true, there);
    await stage("online");
    first.say({ event: "state", payload: { projects: [], tabs: [], activeTabs: {} } });
    first.end(0);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(states).toEqual([{ id: "m", stage: "online" }]);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["t"]);
  });
});

describe("a server that is in the list twice", () => {
  it("stays with its first name, which gets its core back", async () => {
    show();
    const first = await connection(1);
    first.ready(true, there);
    await stage("online");
    // The own core knows it by now.
    change({ machines: [box, { ...box, id: "again", name: "Again", address: "other" }] });
    show();
    await desk.handlers().connectMachine("again");
    const second = await connection(2);
    second.ready(true, there);
    first.say({ over: "taken" });
    first.end(0);
    const third = await connection(3);
    third.ready(true, there);
    await stage("online");
    expect(states[1]).toMatchObject({ id: "again", stage: "failed" });
    expect(states[1]?.problem).toContain("the same server as “Box”");
    expect(shown.tabs.map(({ id }) => id)).toEqual(["t"]);
    // Once is enough: whoever takes it now is another window.
    third.say({ over: "taken" });
    third.end(0);
    await stage("taken");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(connections).toHaveLength(3);
  });
});

describe("the end of the app", () => {
  it("names a server that was not reached since the start, if its work should end", async () => {
    change({ machinesStop: true });
    show();
    (await connection(1)).end(255);
    await stage("waiting");
    const left = desk.close();
    (await connection(2)).end(255);
    expect(await left).toEqual(["Box"]);
    change({ machinesStop: false });
    show();
  });

  it("names a server that is reached in another way since then, whether that was tried or not", async () => {
    change({ machinesStop: true });
    show();
    (await connection(1)).ready(true, there);
    await stage("online");
    change({ machines: [{ ...box, address: "elsewhere" }] });
    show();
    expect(await desk.close()).toEqual(["Box"]);
    expect(connections).toHaveLength(1);
    await desk.handlers().connectMachine("m");
    (await connection(2)).end(255);
    await stage("failed");
    const left = desk.close();
    (await connection(3)).end(255);
    expect(await left).toEqual(["Box"]);
    change({ machinesStop: false });
    show();
  });

  it("says nothing of it if the work goes on anyway", async () => {
    show();
    (await connection(1)).end(255);
    await stage("waiting");
    expect(await desk.close()).toEqual([]);
    expect(connections).toHaveLength(1);
  });
});
