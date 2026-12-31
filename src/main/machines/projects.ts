import { agentOf, NO_PROJECT } from "@shared/accounts";
import type { Api, Events } from "@shared/api";
import { DEFAULT_SETTINGS } from "@shared/defaults";
import { serverOf } from "@shared/env";
import { t } from "@shared/texts";
import type { Account, AppState, EnvId, Project, Settings, ShellInfo, TabState } from "@shared/types";
import type { Reply } from "../ipc/dispatch";
import { search } from "./agents";
import { ANSWERS } from "./answers";
import { joined, machineOfAccount, machineOfProject, machineOfTab } from "./joined";
import { accountHere, argsThere, envHere, projectHere, shellInfoHere, terminalHere } from "./names";
import { isToldEvent, readProject, readShells, readTold, type Told, toldEvents, toldProblem, toldStates } from "./told";
import { type CoreMethod, NEVER_ON_SERVER, SHOWING, type ThereMethod, WAYS, worksThere } from "./ways";

/** The settings that every core needs. Those of this computer mean nothing on another one. */
function sharedSettings(settings: Settings): Partial<Settings> {
  const { machines, machinesStop, hiddenDistros, editor, ...shared } = settings;
  // An older version may have left something in the file that no core knows any more.
  const known = Object.entries(shared).filter(([name]) => Object.hasOwn(DEFAULT_SETTINGS, name));
  // The browser is in the process with the window, and an agent there would be shown the pages of this computer.
  return { ...Object.fromEntries(known), agentBrowser: false };
}

export interface Ways {
  /** A call to the own core. */
  own(method: string, args: unknown[]): Promise<Reply>;
  /** A call to the core on a server; without a connection it fails and says so. */
  there(machineId: string, method: string, args: unknown[]): Promise<Reply>;
  /** Tells the own core which projects a server has. */
  tell(machineId: string, projects: Project[]): void;
  /** What the page has to know of the servers has changed. */
  changed(): void;
  /** An event of a server that has been checked. */
  receive<K extends keyof Events>(event: K, payload: Events[K]): void;
}

type States = ReturnType<Api["getTabStates"]>;
type Named = { env?: EnvId; projectId?: string } | undefined;
const failed = (error: string): Reply => ({ ok: false, error });
const isCore = (method: string): method is CoreMethod => Object.hasOwn(WAYS, method);

/** The projects of the servers beside those of this computer: one state for the page, and every call to its core. */
export class MachineProjects {
  private readonly told = new Map<string, Told>();
  private readonly sent = new Map<string, string>();
  private readonly shells = new Map<string, ShellInfo[]>();
  /** Of tabs and accounts, also of those that have gone with the connection: a late call for one is none for this computer. */
  private readonly owners = new Map<string, string>();
  /** How the tabs of the servers are, as far as they have told it. */
  private readonly tabStates = new Map<string, TabState>();
  /** Tabs with an agent that was at work when the connection was cut: the user has not heard how that has ended. */
  private readonly unheard = new Set<string>();
  private state: AppState | undefined;
  private settings = "";

  constructor(private readonly ways: Ways) {}

  /** The state for the page. To be called with everything the own core says. */
  follow(own: AppState): AppState {
    const settings = JSON.stringify(sharedSettings(own.settings));
    if (settings !== this.settings) {
      this.settings = settings;
      for (const machineId of this.told.keys()) this.share(machineId);
    }
    const state = joined(own, this.told);
    this.state = state;
    if (this.told.size > 0) {
      for (const { id } of state.tabs) {
        const owner = machineOfTab(state, id);
        if (owner !== undefined) this.owners.set(id, owner);
      }
      for (const { id } of state.accounts) {
        const owner = machineOfAccount(state, id);
        if (owner !== undefined) this.owners.set(id, owner);
      }
    }
    return state;
  }

  isAway(projectId: string): boolean {
    return this.state !== undefined && machineOfProject(this.state, projectId) !== undefined;
  }

  /** The core on the server is there. */
  ready(machineId: string, state: unknown): void {
    this.sent.delete(machineId);
    this.take(machineId, state);
    this.share(machineId);
    void this.findShells(machineId);
    void this.ways.there(machineId, "getTabStates", []).then((reply) => {
      const states = toldStates.safeParse(reply.ok ? reply.value : undefined);
      if (!states.success) return;
      for (const [tabId, one] of Object.entries(states.data)) {
        // An agent whose shell has ended was cut off, and has not finished.
        const acted = one !== "exited" && this.unheard.has(tabId);
        this.receive(machineId, "tabState", { tabId, state: one, acted });
      }
    });
  }

  gone(machineId: string): void {
    if (this.forget(machineId)) this.ways.changed();
  }

  /** The same without a word to the page, for somebody who is about to tell it the state anyway. */
  forget(machineId: string): boolean {
    this.shells.delete(machineId);
    for (const [tabId, state] of this.tabStates) {
      if (this.owners.get(tabId) !== machineId) continue;
      this.tabStates.delete(tabId);
      const tab = this.state?.tabs.find(({ id }) => id === tabId);
      // Without an agent it was only a command.
      if (state === "working" && tab && agentOf(tab)) this.unheard.add(tabId);
    }
    return this.told.delete(machineId);
  }

  receive(machineId: string, event: string, payload: unknown): void {
    if (event === "state") this.take(machineId, payload);
    if (event === "problem") {
      const problem = toldProblem.safeParse(payload);
      if (!problem.success) return;
      this.ways.receive("problem", { message: `${this.nameOf(machineId)}: ${problem.data.message}` });
    }
    if (!isToldEvent(event) || !this.state) return;
    const parsed = toldEvents[event].safeParse(payload);
    if (!parsed.success) return;
    const said = parsed.data;
    const owner = "tabId" in said ? machineOfTab(this.state, said.tabId) : machineOfProject(this.state, said.projectId);
    if (owner !== machineId) return;
    const change = event === "tabState" ? toldEvents.tabState.safeParse(payload).data : undefined;
    if (change) {
      this.tabStates.set(change.tabId, change.state);
      this.unheard.delete(change.tabId);
    }
    this.ways.receive(event, said as never);
  }

  /** Passes a call of the page on to the core it is for. */
  async call(method: string, args: unknown[]): Promise<Reply> {
    // The own core says that there is no such call.
    if (!isCore(method)) return this.ways.own(method, args);
    if (method === "refreshLimits") return this.refreshLimits(args as Parameters<Api["refreshLimits"]>);
    if (method === "discoverAccounts") return this.discoverAccounts();
    const machineId = this.ownerOf(method, args);
    if (machineId === undefined) return this.callOwn(method, args);
    if (NEVER_ON_SERVER.has(method)) {
      return failed(method === "translatePaths" ? t().machines.noFiles : t().machines.notHere);
    }
    if (!worksThere(method)) return failed(t().machines.notThere);
    if (method === "addProject" || method === "createProject") return this.addProject(machineId, method, args);
    const reply = await this.ways.there(machineId, method, argsThere(machineId, method, args));
    if (!reply.ok) return reply;
    const isBack = method === "setProjectInactive" && args[1] === false;
    if (SHOWING.has(method) || isBack) await this.show(args[0]);
    return this.replyHere(machineId, method, args, reply);
  }

  /** The server a call is for, or `undefined` for this computer. */
  private ownerOf(method: CoreMethod, args: unknown[]): string | undefined {
    const { state } = this;
    if (!state) return undefined;
    const [first, second] = args;
    const byName = (one: Named) =>
      (one?.env && serverOf(one.env)) || (one?.projectId ? machineOfProject(state, one.projectId) : undefined);
    switch (WAYS[method]) {
      case "project":
        return machineOfProject(state, first);
      case "tab":
        return machineOfTab(state, first) ?? this.ownerOfGone(state, first);
      case "env":
        return typeof first === "string" ? (serverOf(first as EnvId) ?? undefined) : undefined;
      case "input":
      case "where":
      case "session":
        return byName(first as Named);
      case "look":
        return byName(second as Named);
      case "account":
        return this.owners.get(String(first));
      case "handOver":
        return byName(first as Named) ?? byName(second as Named);
      default:
        return undefined;
    }
  }

  private ownerOfGone({ tabs }: AppState, tabId: unknown): string | undefined {
    return tabs.some(({ id }) => id === tabId) ? undefined : this.owners.get(String(tabId));
  }

  private async callOwn(method: CoreMethod, args: unknown[]): Promise<Reply> {
    if (method === "setActiveProject") return this.activate(args[0]);
    const reply = await this.ways.own(method, args);
    if (!reply.ok) return reply;
    if (method === "getState") {
      // The page is loaded anew after a failure of the own core, which may have missed what it was told.
      this.sent.clear();
      for (const [machineId, told] of this.told) this.tellOwn(machineId, told);
      return { ok: true, value: this.follow(reply.value as AppState) };
    }
    if (method === "getTabStates") return { ok: true, value: this.allStates(reply.value as States) };
    if (method === "listShells") return { ok: true, value: this.allShells(reply.value as ShellInfo[]) };
    return reply;
  }

  /** Each core reads those of its own accounts. */
  private async refreshLimits([ids, ...rest]: Parameters<Api["refreshLimits"]>): Promise<Reply> {
    const owners = new Set(ids.map((id) => this.owners.get(id)));
    const replies = await Promise.all(
      [...owners].map((machineId) => {
        const args = [ids.filter((id) => this.owners.get(id) === machineId), ...rest];
        return machineId === undefined
          ? this.ways.own("refreshLimits", args)
          : this.ways.there(machineId, "refreshLimits", args);
      }),
    );
    return replies.find(({ ok }) => !ok) ?? { ok: true, value: undefined };
  }

  private async discoverAccounts(): Promise<Reply> {
    const own = await this.ways.own("discoverAccounts", []);
    if (!own.ok) return own;
    const { found, skipped } = own.value as Awaited<ReturnType<Api["discoverAccounts"]>>;
    const machines = this.state?.settings.machines ?? [];
    const there = await Promise.all(
      machines.map(async ({ id }) => {
        const reply = this.told.has(id) && (await this.ways.there(id, "discoverAccounts", []));
        const read = search.safeParse(reply && (reply as { value?: unknown }).value);
        return { env: envHere(id), found: read.data?.found };
      }),
    );
    const value = {
      found: there.reduce((sum, one) => sum + (one.found ?? 0), found),
      skipped: [...skipped, ...there.filter((one) => one.found === undefined).map(({ env }) => env)],
    };
    return { ok: true, value };
  }

  /** The page gets what is known already: a slow server must not hold up the menu. */
  private allShells(own: ShellInfo[]): ShellInfo[] {
    for (const machineId of this.told.keys()) void this.findShells(machineId);
    return [...own, ...[...this.shells.values()].flat()];
  }

  private async findShells(machineId: string): Promise<void> {
    const reply = await this.ways.there(machineId, "listShells", []);
    if (!reply.ok || !this.told.has(machineId)) return;
    this.shells.set(
      machineId,
      readShells(reply.value).map((one) => shellInfoHere(machineId, one)),
    );
  }

  /** Also without asking: the page shows nothing before it has them, and one server may be silent. */
  private allStates(own: States): States {
    const there = [...this.tabStates].filter(([tabId]) => this.state && machineOfTab(this.state, tabId) !== undefined);
    return { ...Object.fromEntries(there), ...own };
  }

  /** The project comes into the list of the own core first; the group is only known there. */
  private async addProject(machineId: string, method: ThereMethod, [input]: unknown[]): Promise<Reply> {
    const { groupId, ...folder } = input as Parameters<Api["addProject"]>[0];
    const reply = await this.ways.there(machineId, method, argsThere(machineId, method, [folder]));
    // Nothing has been made: the folder is there already.
    if (!reply.ok || reply.value === null) return reply;
    const project = readProject(reply.value);
    if (!project) return failed(t().machines.notUnderstood);
    if (groupId !== undefined) {
      const members = this.state?.projects.filter((one) => one.groupId === groupId && one.id !== project.id) ?? [];
      const placed = await this.ways.own("placeProjects", [groupId, [...members.map((one) => one.id), project.id]]);
      if (!placed.ok) return placed;
    }
    await this.show(project.id);
    return { ok: true, value: projectHere(machineId, project) };
  }

  /** Checked, and a terminal or an account has the names of this computer for the page. */
  private replyHere(
    machineId: string,
    method: keyof typeof ANSWERS,
    args: unknown[],
    reply: Reply & { ok: true },
  ): Reply {
    const read = ANSWERS[method].safeParse(reply.value);
    if (!read.success || !this.isItsOwn(machineId, args, read.data)) return failed(t().machines.notUnderstood);
    const value = read.data;
    if (method === "addAccount") return { ok: true, value: accountHere(machineId, value as Account) };
    const isTerminal = typeof value === "object" && value !== null && "kind" in value && value.kind === "terminal";
    return { ok: true, value: isTerminal ? terminalHere(machineId, value) : value };
  }

  /** The page does what the user wants in the tab it is told of, so a server may name none but its own. */
  private isItsOwn(machineId: string, [asked]: unknown[], value: unknown): boolean {
    if (typeof value !== "object" || value === null || !this.state) return true;
    if ("info" in value) return (value.info as { tabId: string }).tabId === asked;
    if (!("projectId" in value && "id" in value)) return true;
    const { id, projectId } = value as { id: string; projectId: string };
    const isThere = projectId === NO_PROJECT || machineOfProject(this.state, projectId) === machineId;
    const owner = this.owners.get(id) ?? machineId;
    const isTaken = this.state.tabs.some((tab) => tab.id === id) && machineOfTab(this.state, id) !== machineId;
    return isThere && owner === machineId && !isTaken;
  }

  /** A project that was put aside comes back with it, and only its own core can do that. */
  private async activate(projectId: unknown): Promise<Reply> {
    const machineId = this.state && machineOfProject(this.state, projectId);
    const isResting = this.state?.projects.some(({ id, inactive }) => id === projectId && inactive);
    if (machineId !== undefined && isResting) return this.call("setProjectInactive", [projectId, false]);
    return this.ways.own("setActiveProject", [projectId]);
  }

  private async show(projectId: unknown): Promise<void> {
    if (this.state?.activeProjectId !== projectId) await this.ways.own("setActiveProject", [projectId]);
  }

  private take(machineId: string, state: unknown): void {
    const told = readTold(state);
    if (!told) return;
    this.told.set(machineId, told);
    // The answer of the own core brings them to the page, too.
    this.tellOwn(machineId, told);
    this.ways.changed();
  }

  private tellOwn(machineId: string, told: Told): void {
    const own = told.projects.map((one) => projectHere(machineId, one));
    const projects = JSON.stringify(own);
    if (projects === this.sent.get(machineId)) return;
    this.sent.set(machineId, projects);
    this.ways.tell(machineId, own);
  }

  private share(machineId: string): void {
    void this.ways.there(machineId, "updateSettings", [JSON.parse(this.settings || "{}")]).then((reply) => {
      if (reply.ok) return;
      this.ways.receive("problem", { message: `${this.nameOf(machineId)}: ${reply.error}` });
    });
  }

  private nameOf(machineId: string): string {
    return this.state?.settings.machines.find(({ id }) => id === machineId)?.name ?? t().machines.unnamed;
  }
}
