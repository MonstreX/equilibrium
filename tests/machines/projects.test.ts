import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Reply } from "../../src/main/ipc/dispatch";
import { followMachine, forgetMachines, keepLooks, keepWish, leaveMachine } from "../../src/main/ipc/machine-projects";
import { MachineProjects } from "../../src/main/machines/projects";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AppState, FileTab, Project, TerminalTab } from "../../src/shared/types";

const project = (id: string, more: Partial<Project> = {}): Project => ({
  ...{ id, name: id, path: `/home/me/${id}`, env: "linux", color: "#112233", provider: "claude" },
  ...{ accounts: {}, commands: [], allowedSites: [] },
  ...more,
});
const terminal = (id: string, projectId: string, more: Partial<TerminalTab> = {}): TerminalTab => ({
  ...{ id, projectId, kind: "terminal", title: id, shell: "linux" },
  ...more,
});
const file = (id: string, projectId: string): FileTab => ({ id, projectId, kind: "file", title: id, path: "a.ts" });
const machine = (id: string) => ({ id, name: id.toUpperCase(), address: id, login: "auto" as const });

/** The own core with what matters here. */
let own: AppState;
const store = {
  get state() {
    return own;
  },
  update: (change: (state: AppState) => void) => change(own),
};
let shown: AppState;
const calls: string[] = [];
const received = vi.fn();
let answer: (machineId: string, method: string) => Reply;
let projects: MachineProjects;
const show = () => {
  shown = projects.follow(structuredClone(own));
};
const callOwn = vi.fn((method: string, args: unknown[]): Reply => {
  calls.push(`own ${method} ${JSON.stringify(args)}`);
  if (method === "setActiveProject") own.activeProjectId = args[0] as string;
  if (method === "getState") return { ok: true, value: own };
  if (method === "updateProject") keepLooks(store, args[0] as string, args[1] as Partial<Project>);
  if (method === "removeProject") keepWish(store, args[0] as string, "remove");
  if (method === "setProjectInactive") keepWish(store, args[0] as string, args[1] ? "rest" : "return");
  if (method === "listShells") return { ok: true, value: [{ id: "cmd", name: "cmd", env: "win" }] };
  return { ok: true, value: method === "getTabStates" ? { o1: "idle" } : null };
});

/** What the core on a machine says of itself. */
const state = (list: Project[], tabs: unknown[] = [], activeTabs = {}) => ({ projects: list, tabs, activeTabs });

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  answer = () => ({ ok: true, value: {} });
  own = {
    ...{ open: true, accounts: [], limits: {}, searched: [], skippedSystems: [] },
    ...{ newPlaces: {}, pastUses: [], chains: [], agentChoices: {} },
    window: { width: 1, height: 1, maximized: false },
    projects: [project("o", { env: "win", path: "C:\\o" })],
    groups: [{ id: "g", name: "G", icon: "star", color: "#112233", folded: false }],
    tabs: [terminal("o1", "o")],
    activeProjectId: "o",
    activeTabs: { o: "o1" },
    settings: { ...DEFAULT_SETTINGS, machines: [machine("a"), machine("b")], editor: "C:\\code.exe" },
  };
  projects = new MachineProjects({
    own: async (method, args) => callOwn(method, args),
    there: async (machineId, method, args) => {
      calls.push(`${machineId} ${method} ${JSON.stringify(args)}`);
      return answer(machineId, method);
    },
    tell: (machineId, list) => {
      followMachine(store, machineId, list);
      show();
    },
    changed: show,
    receive: received,
  });
  show();
});

describe("the list of all projects", () => {
  it("has those of the machines with their tabs, and keeps them without a connection", () => {
    projects.ready("a", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    expect(shown.projects.map(({ id, env }) => [id, env])).toEqual([
      ["o", "win"],
      ["p", "ssh:a"],
    ]);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["o1", "t", "f"]);
    expect(shown.activeTabs).toEqual({ o: "o1", p: "t" });
    projects.gone("a");
    expect(shown.projects.map(({ id }) => id)).toEqual(["o", "p"]);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["o1"]);
  });

  it("keeps their groups and order when the machine tells something new", () => {
    projects.ready("a", state([project("p"), project("q")]));
    const q = own.projects.find(({ id }) => id === "q") as Project;
    own.projects = [{ ...q, groupId: "g" }, ...own.projects.filter(({ id }) => id !== "q")];
    projects.receive("a", "state", state([project("p", { name: "new" }), project("q", { groupId: "x" })]));
    expect(own.projects.map(({ id, name, groupId }) => [id, name, groupId])).toEqual([
      ["q", "q", "g"],
      ["o", "o", undefined],
      ["p", "new", undefined],
    ]);
  });

  it("shows a neighbour when the project in front of the user goes or is put aside", () => {
    projects.ready("a", state([project("p"), project("q")]));
    own.activeProjectId = "p";
    projects.receive("a", "state", state([project("p", { inactive: true }), project("q")]));
    expect(own.activeProjectId).toBe("q");
    projects.receive("a", "state", state([]));
    expect(own.activeProjectId).toBe("o");
  });

  it("loses those of a machine that is not in the settings any more", () => {
    projects.ready("a", state([project("p")]));
    projects.ready("b", state([project("r")]));
    own.activeProjectId = "p";
    own.settings = { ...own.settings, machines: [machine("b")] };
    forgetMachines(own);
    expect(own.projects.map(({ id }) => id)).toEqual(["o", "r"]);
    expect(own.activeProjectId).toBe("r");
    // It may still have something to say on its way out.
    followMachine(store, "a", [project("p", { env: "ssh:a" })]);
    expect(own.projects.map(({ id }) => id)).toEqual(["o", "r"]);
  });
});

describe("a machine", () => {
  it("cannot speak for the projects and tabs of this computer or of another machine", () => {
    projects.ready("a", state([project("p")], [terminal("t", "p")]));
    projects.ready(
      "b",
      state([project("o"), project("p"), project("r")], [terminal("t", "r"), terminal("x", "p"), terminal("o1", "r")]),
    );
    expect(shown.projects.map(({ id, env }) => [id, env])).toEqual([
      ["o", "win"],
      ["p", "ssh:a"],
      ["r", "ssh:b"],
    ]);
    expect(shown.tabs.map(({ id, projectId }) => [id, projectId])).toEqual([
      ["o1", "o"],
      ["t", "p"],
    ]);
    received.mockClear();
    for (const tabId of ["t", "o1", "x"]) projects.receive("b", "termData", { tabId, data: "x", start: 0 });
    projects.receive("b", "gitChanged", { projectId: "o" });
    projects.receive("b", "clipboard", { text: "x" });
    projects.receive("a", "termData", { tabId: "t", data: 5, start: 0 });
    expect(received).not.toHaveBeenCalled();
    projects.receive("a", "termData", { tabId: "t", data: "y", start: 0 });
    expect(received).toHaveBeenCalledWith("termData", { tabId: "t", data: "y", start: 0 });
  });

  it("is not heard with something that has another form, and its panes stay together", () => {
    const strange = { ...project("s"), icon: "https://example.com/x.png" };
    projects.ready(
      "a",
      state([project("p"), strange, project("w", { env: "win" })], [terminal("t", "p", { paneOf: "o1" }), { id: "c" }]),
    );
    expect(shown.projects.map(({ id }) => id)).toEqual(["o", "p"]);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["o1"]);
    projects.receive("a", "state", { projects: "many" });
    expect(shown.projects.map(({ id }) => id)).toEqual(["o", "p"]);
  });

  it("gets the settings, but not those of this computer, and again only when they change", () => {
    projects.ready("a", state([]));
    const shared = () => calls.filter((call) => call.startsWith("a updateSettings"));
    expect(shared()).toHaveLength(1);
    const [settings] = JSON.parse(shared()[0]?.slice("a updateSettings ".length) ?? "[]");
    expect(settings).toMatchObject({ language: "en", agentBrowser: true });
    for (const name of ["machines", "editor", "hiddenDistros"]) expect(settings).not.toHaveProperty(name);
    show();
    expect(shared()).toHaveLength(1);
    own.settings = { ...own.settings, language: "ru" };
    show();
    expect(shared()).toHaveLength(2);
  });

  it("may nest panes, but not without an end", () => {
    const nested = (depth: number) => {
      let panes: unknown = "t";
      for (let count = 0; count < depth; count++) panes = { side: "right", share: 0.5, first: panes, second: "t" };
      return { ...terminal("t", "p"), panes };
    };
    const tabsWith = (tab: unknown) => {
      projects.receive("a", "state", state([project("p")], [tab]));
      return shown.tabs.map(({ id }) => id);
    };
    expect(tabsWith(nested(20))).toEqual(["o1", "t"]);
    expect(tabsWith(nested(20_000))).toEqual(["o1"]);
    expect(tabsWith({ ...terminal("t", "p"), panes: { side: "up" } })).toEqual(["o1"]);
  });

  it("has no project whose name would lead to another folder here", () => {
    projects.ready("a", state([project("p"), project("../q"), project("P"), project("a/b")]));
    expect(shown.projects.map(({ id }) => id)).toEqual(["o", "p"]);
  });

  it("has no panes of somebody else", () => {
    const split = (second: string) => ({ side: "right", share: 0.5, first: "t", second }) as const;
    const tell = (second: string) => {
      const tabs = [
        terminal("t", "p", { panes: split(second), activePane: second }),
        terminal("u", "p", { paneOf: "t" }),
      ];
      projects.receive("a", "state", state([project("p")], tabs));
      return shown.tabs.find(({ id }) => id === "t");
    };
    projects.ready("a", state([project("p")]));
    expect(tell("u")).toMatchObject({ panes: split("u"), activePane: "u" });
    expect(tell("o1")).not.toHaveProperty("panes");
    expect(tell("o1")).not.toHaveProperty("activePane");
  });

  it("cannot answer a call with something the page does not expect", async () => {
    projects.ready("a", state([project("p")]));
    const said = async (method: string, value: unknown) => {
      answer = () => ({ ok: true, value });
      const reply = await projects.call(method, ["p", "x"]);
      return reply.ok ? reply.value : reply.error;
    };
    const entry = { name: "a", path: "a", dir: false };
    expect(await said("listDir", [{ ...entry, more: 1 }])).toEqual([entry]);
    const strange = "The server has sent something this app does not understand.";
    expect(await said("listDir", { length: 1 })).toBe(strange);
    expect(await said("listDir", [null])).toBe(strange);
    const picture = { kind: "image", size: 1, dataUrl: "https://example.com/a.png" };
    expect(await said("readFile", picture)).toBe(strange);
    expect(
      await said("gitHistory", { commits: [{ hash: "a", author: "b", date: 1, subject: "c" }], hasMore: false }),
    ).toBe(strange);
    expect(await said("gitCheckout", { any: "thing" })).toBeUndefined();
  });

  it("is named when it has a problem to tell", () => {
    projects.receive("a", "problem", { message: "The disk is full." });
    expect(received).toHaveBeenCalledWith("problem", { message: "A: The disk is full." });
  });
});

describe("a wish for a project whose server is not connected", () => {
  const list = () => own.projects.map(({ id, inactive }) => (inactive ? `(${id})` : id));
  const told = (...all: Project[]) => projects.receive("a", "state", state(all));
  const toServer = () => calls.filter((call) => /^a (remove|setProjectI|updateP)/.test(call));
  beforeEach(() => {
    projects.ready("a", state([project("p"), project("q")]));
    projects.gone("a");
    calls.length = 0;
  });

  it("takes the project out of the list at once, and the server removes it when it is back", async () => {
    own.activeProjectId = "p";
    show();
    expect(await projects.call("removeProject", ["p"])).toMatchObject({ ok: true });
    expect(list()).toEqual(["o", "q"]);
    expect(own.activeProjectId).toBe("q");
    expect(toServer()).toEqual([]);
    show();
    projects.ready("a", state([project("p"), project("q")]));
    // It has not heard of it yet, and does not bring the project back.
    expect(list()).toEqual(["o", "q"]);
    expect(toServer()).toEqual(['a removeProject ["p"]']);
    told(project("q"));
    expect(own.wishes).toEqual({});
    // The folder was added there anew, perhaps from another computer.
    told(project("q"), project("p"));
    expect(list()).toEqual(["o", "q", "p"]);
  });

  it("is the same while the connection is being restored", async () => {
    projects.ready("a", state([project("p"), project("q")]));
    projects.part("a");
    await projects.call("removeProject", ["p"]);
    expect(list()).toEqual(["o", "q"]);
    // The page is loaded anew, and what the server has told before is all there is.
    await projects.call("getState", []);
    expect(list()).toEqual(["o", "q"]);
  });

  it("puts it aside and brings it back, and only the last one counts", async () => {
    await projects.call("setProjectInactive", ["p", true]);
    show();
    expect(list()).toEqual(["o", "(p)", "q"]);
    // As with a click on it.
    await projects.call("setActiveProject", ["p"]);
    expect(list()).toEqual(["o", "p", "q"]);
    expect(own.activeProjectId).toBe("p");
    await projects.call("setProjectInactive", ["q", true]);
    show();
    projects.ready("a", state([project("p"), project("q")]));
    expect(toServer()).toEqual(['a setProjectInactive ["q",true]']);
    expect(list()).toEqual(["o", "p", "(q)"]);
    show();
    // Before the server has done it, the user wants the opposite. The server may tell of both at once.
    await projects.call("setProjectInactive", ["q", false]);
    told(project("p"), project("q"));
    expect(list()).toEqual(["o", "p", "q"]);
    expect(toServer().at(-1)).toBe('a setProjectInactive ["q",false]');
    expect(own.wishes).toEqual({});
  });

  it("changes its looks and commands, each in the names of its side, together with the other wishes", async () => {
    const command = { id: "c", name: "dev", command: "npm run dev", shell: "ssh:a" };
    await projects.call("updateProject", ["p", { name: "Shop", icon: "" }]);
    await projects.call("updateProject", ["p", { commands: [command] }]);
    await projects.call("setProjectInactive", ["p", true]);
    show();
    expect(shown.projects.find(({ id }) => id === "p")).toMatchObject({ name: "Shop", commands: [command] });
    projects.ready("a", state([project("p"), project("q")]));
    const there = { name: "Shop", commands: [{ ...command, shell: "linux" }] };
    expect(toServer()).toEqual([
      `a updateProject ${JSON.stringify(["p", { name: "Shop", icon: "", commands: there.commands }])}`,
      'a setProjectInactive ["p",true]',
    ]);
    // It does one after the other.
    told(project("p", there), project("q"));
    expect(list()).toEqual(["o", "(p)", "q"]);
    expect(own.wishes).toEqual({ p: { server: "a", wish: "rest" } });
    told(project("p", { ...there, inactive: true }), project("q"));
    expect(own.wishes).toEqual({});
    expect(own.projects.find(({ id }) => id === "p")?.name).toBe("Shop");
  });

  it("reaches a server that comes back while the own core still takes it in", async () => {
    callOwn.mockImplementationOnce(() => {
      projects.ready("a", state([project("p"), project("q")]));
      keepWish(store, "p", "remove");
      return { ok: true, value: null };
    });
    await projects.call("removeProject", ["p"]);
    expect(toServer()).toEqual(['a removeProject ["p"]']);
  });

  it("is not undone by the tab the user has turned to before", async () => {
    projects.ready("a", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    projects.part("a");
    await projects.call("setActiveTab", ["p", "f"]);
    await projects.call("setProjectInactive", ["p", true]);
    show();
    calls.length = 0;
    projects.ready("a", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    expect(toServer()).toEqual(['a setProjectInactive ["p",true]']);
    expect(calls.filter((call) => call.startsWith("a setActiveTab"))).toEqual([]);
  });

  it("gives way to the next one: a tab that is opened brings its project back", async () => {
    projects.ready("a", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    projects.part("a");
    await projects.call("setProjectInactive", ["p", true]);
    show();
    calls.length = 0;
    await projects.call("setActiveTab", ["p", "f"]);
    expect(own).toMatchObject({ activeProjectId: "p", wishes: { p: { wish: "return" } } });
    expect(list()).toContain("p");
    show();
    projects.ready("a", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    expect(toServer()).toEqual([]);
    expect(calls).toContain('a setActiveTab ["p","f"]');
    expect(own.wishes).toEqual({});
  });

  it("stays when the server cannot do it, and the user hears of that", async () => {
    await projects.call("removeProject", ["p"]);
    show();
    answer = (_id, method) => (method === "removeProject" ? { ok: false, error: "No." } : { ok: true, value: {} });
    projects.ready("a", state([project("p"), project("q")]));
    await vi.waitUntil(() => received.mock.calls.length > 0);
    expect(received).toHaveBeenCalledWith("problem", { message: "A: No." });
    told(project("p"), project("q", { name: "new" }));
    expect(list()).toEqual(["o", "q"]);
  });

  it("is forgotten with the server, as is that the user has disconnected it", () => {
    keepWish(store, "p", "rest");
    leaveMachine(store, "a", true);
    leaveMachine(store, "b", true);
    leaveMachine(store, "gone", true);
    expect(own.disconnected).toEqual(["a", "b"]);
    own.settings = { ...own.settings, machines: [machine("b")] };
    forgetMachines(own);
    expect(own).toMatchObject({ wishes: {}, disconnected: ["b"] });
    leaveMachine(store, "b", false);
    expect(own.disconnected).toEqual([]);
  });

  it("is none for a project of this computer", () => {
    expect(keepWish(store, "o", "remove")).toBe(false);
    expect(list()).toContain("o");
  });
});

describe("a call of the page", () => {
  beforeEach(() => {
    projects.ready("a", state([project("p")], [terminal("t", "p")]));
    calls.length = 0;
  });

  it("goes to the core that has the project or the tab", async () => {
    await projects.call("termWrite", ["t", "ls"]);
    await projects.call("termWrite", ["o1", "ls"]);
    await projects.call("gitStatus", ["p"]);
    await projects.call("gitStatus", ["o"]);
    await projects.call("listEnvDirs", ["ssh:a", "/"]);
    await projects.call("listEnvDirs", ["wsl:x", "/"]);
    expect(calls).toEqual([
      'a termWrite ["t","ls"]',
      'own termWrite ["o1","ls"]',
      'a gitStatus ["p"]',
      'own gitStatus ["o"]',
      'a listEnvDirs ["linux","/"]',
      'own listEnvDirs ["wsl:x","/"]',
    ]);
  });

  it("is refused when it does not work on a server, and never done here instead", async () => {
    expect(await projects.call("openInEditor", ["p", "a.ts"])).toEqual({
      ok: false,
      error: "The programs of this computer do not reach the files of a server.",
    });
    expect(calls).toEqual([]);
  });

  it("for a tab that has gone with the connection does not come to this computer", async () => {
    projects.gone("a");
    await projects.call("termWrite", ["t", "rm"]);
    expect(calls).toEqual(['a termWrite ["t","rm"]']);
  });

  it("names shells and systems as each side does", async () => {
    answer = (_id, method) => ({
      ok: true,
      value: method === "listShells" ? [{ id: "linux", name: "zsh", env: "linux" }] : terminal("n", "p"),
    });
    const opened = await projects.call("openTerminal", ["p", { shell: "ssh:a/bash", cwd: "ssh:a" }]);
    expect(calls[0]).toBe('a openTerminal ["p",{"shell":"bash","cwd":"ssh:a"}]');
    expect(opened).toMatchObject({ ok: true, value: { id: "n", shell: "ssh:a" } });
    // What a server has is known only after the answer, and nobody waits for it.
    await projects.call("listShells", []);
    expect(await projects.call("listShells", [])).toEqual({
      ok: true,
      value: [
        { id: "cmd", name: "cmd", env: "win" },
        { id: "ssh:a", name: "zsh", env: "ssh:a" },
      ],
    });
  });

  it("brings back a project that was put aside in the core it is in", async () => {
    projects.receive("a", "state", state([project("p", { inactive: true })]));
    calls.length = 0;
    await projects.call("setActiveProject", ["p"]);
    expect(calls).toEqual(['a setProjectInactive ["p",false]', 'own setActiveProject ["p"]']);
  });

  it("goes nowhere else when the machine is not connected", async () => {
    answer = () => ({ ok: false, error: "A is not connected." });
    projects.gone("a");
    expect(await projects.call("openTerminal", ["p", {}])).toEqual({ ok: false, error: "A is not connected." });
    expect(calls).toEqual(['a openTerminal ["p",{}]']);
  });

  it("finds the tabs of a machine as they were while its connection is being restored", async () => {
    projects.receive("a", "state", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    calls.length = 0;
    projects.part("a");
    expect(shown.parted).toEqual(["a"]);
    expect(shown.away).toEqual([]);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["o1", "t", "f"]);
    // What the page only tells is not missed there, and to look at another tab nobody needs the server.
    expect(await projects.call("termAck", ["t", 5])).toMatchObject({ ok: true });
    expect(await projects.call("setActiveTab", ["p", "f"])).toMatchObject({ ok: true });
    expect(await projects.call("getTabStates", [])).toMatchObject({ ok: true });
    expect(calls.filter((call) => call.startsWith("a "))).toEqual([]);
    expect(shown.activeTabs.p).toBe("f");
    await projects.call("termWrite", ["t", "x"]);
    expect(calls.at(-1)).toBe('a termWrite ["t","x"]');
    // The server learns of it, and what it still says does not turn the page back.
    projects.ready("a", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    expect(shown.parted).toEqual([]);
    expect(shown.activeTabs.p).toBe("f");
    expect(calls).toContain('a setActiveTab ["p","f"]');
    await Promise.resolve();
    projects.receive("a", "state", state([project("p")], [terminal("t", "p"), file("f", "p")], { p: "t" }));
    expect(shown.activeTabs.p).toBe("t");
  });

  it("finds no tabs of a machine any more once the app has given up", () => {
    projects.part("a");
    projects.gone("a");
    expect(shown.parted).toEqual([]);
    expect(shown.away).toEqual(["a"]);
    expect(shown.tabs.map(({ id }) => id)).toEqual(["o1"]);
    // One that has never been there has nothing to keep.
    projects.part("a");
    expect(shown.away).toEqual(["a"]);
  });

  it("shows the project in which something is opened", async () => {
    await projects.call("setActiveTab", ["p", "t"]);
    expect(calls).toEqual(['a setActiveTab ["p","t"]', 'own setActiveProject ["p"]']);
    show();
    calls.length = 0;
    await projects.call("setActiveTab", ["p", "t"]);
    expect(calls).toHaveLength(1);
  });

  it("adds a folder there and puts the project into its group here", async () => {
    answer = (_id, method) => {
      if (method !== "addProject") return { ok: true, value: {} };
      projects.receive("a", "state", state([project("p"), project("n")]));
      return { ok: true, value: project("n") };
    };
    await projects.call("addProject", [{ env: "ssh:a", path: "/n", groupId: "g" }]);
    expect(calls).toEqual([
      'a addProject [{"env":"linux","path":"/n"}]',
      'own placeProjects ["g",["n"]]',
      'own setActiveProject ["n"]',
    ]);
  });

  it("tells the own core once more which projects there are when the page is loaded anew", async () => {
    projects.ready("a", state([project("p")]));
    // It has failed before it could save them.
    own.projects = own.projects.filter(({ id }) => id === "o");
    projects.receive("a", "state", state([project("p")]));
    expect(own.projects.map(({ id }) => id)).toEqual(["o"]);
    await projects.call("getState", []);
    expect(own.projects.map(({ id }) => id)).toEqual(["o", "p"]);
  });

  it("knows how the tabs everywhere are, and waits for no server", async () => {
    answer = () => ({ ok: true, value: { t: "working", o1: "error" } });
    projects.ready("a", state([project("p")], [terminal("t", "p")]));
    await vi.waitUntil(() => received.mock.calls.length > 0);
    calls.length = 0;
    expect(await projects.call("getTabStates", [])).toEqual({ ok: true, value: { o1: "idle", t: "working" } });
    projects.receive("a", "tabState", { tabId: "t", state: "attention", acted: false });
    projects.receive("b", "tabState", { tabId: "t", state: "error", acted: false });
    expect(await projects.call("getTabStates", [])).toEqual({ ok: true, value: { o1: "idle", t: "attention" } });
    expect(calls.filter((call) => !call.startsWith("own"))).toEqual([]);
    const reply = await projects.call("getState", []);
    expect(reply.ok && (reply.value as AppState).tabs.map(({ id }) => id)).toEqual(["o1", "t"]);
  });
});
