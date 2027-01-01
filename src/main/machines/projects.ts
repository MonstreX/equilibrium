import { agentOf, NO_PROJECT } from "@shared/accounts";
import type { Api, Events, PastConversation } from "@shared/api";
import { serverOf } from "@shared/env";
import { t } from "@shared/texts";
import type { AppState, EnvId, Project, ShellInfo, TabState } from "@shared/types";
import { z } from "zod";
import type { Reply } from "../ipc/dispatch";
import { search } from "./agents";
import { ANSWERS, namedHere } from "./answers";
import { isBetweenComputers, joined, machineOfAccount, machineOfProject, machineOfTab } from "./joined";
import { argsThere, envHere, projectHere, settingsThere, shellInfoHere } from "./names";
import { isToldEvent, readProject, readShells, readTold, type Told, toldEvents, toldProblem, toldStates } from "./told";
import { type CoreMethod, NEVER_ON_SERVER, QUIET, SHOWING, type ThereMethod, WAYS, worksThere } from "./ways";
import { fulfil, isWish } from "./wishes";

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

/** Something goes on in the tab, or it waits for the user. */
const BUSY: TabState[] = ["working", "background", "attention"];

type States = ReturnType<Api["getTabStates"]>;
type Named = { env?: EnvId; projectId?: string } | undefined;
const failed = (error: string): Reply => ({ ok: false, error });
const isCore = (method: string): method is CoreMethod => Object.hasOwn(WAYS, method);

/** The projects of the servers beside those of this computer: one state for the page, and every call to its core. */
export class MachineProjects {
  private readonly told = new Map<string, Told>();
  /** Servers of `told` whose connection is being restored. */
  private readonly parted = new Set<string>();
  /** The tab the user has turned to in a project meanwhile. */
  private readonly turned = new Map<string, string>();
  private readonly sent = new Map<string, string>();
  private readonly shells = new Map<string, ShellInfo[]>();
  /** Of tabs and accounts, also of those that have gone with the connection: a late call for one is none for this computer. */
  private readonly owners = new Map<string, string>();
  /** How the tabs of the servers are, as far as they have told it. */
  private readonly tabStates = new Map<string, TabState>();
  /** Tabs with an agent that was at work when the connection was cut: the user has not heard how that has ended. */
  private readonly unheard = new Set<string>();
  /** How tabs were when their connection was cut. A core that is a new one says nothing of those nobody has opened. */
  private readonly before = new Map<string, TabState>();
  /** What goes on there with a conversation, by the name the page has for it: a look, or the writing of a file. */
  private readonly begun = new Map<string, string>();
  private state: AppState | undefined;
  private settings = "";

  constructor(private readonly ways: Ways) {}

  /** The state for the page. To be called with everything the own core says. */
  follow(own: AppState): AppState {
    const settings = JSON.stringify(settingsThere(own.settings));
    if (settings !== this.settings) {
      this.settings = settings;
      for (const machineId of this.connected()) this.share(machineId);
    }
    const state = joined(own, this.told, this.parted);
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

  /** The server of a project, `undefined` for one of this computer. */
  serverOf(projectId: string): string | undefined {
    return this.state && machineOfProject(this.state, projectId);
  }
  serverOfTab(tabId: string): string | undefined {
    return this.state && machineOfTab(this.state, tabId);
  }

  /** Another server that has a project of this state: the same core, reached by two names. */
  sameAs(machineId: string, state: unknown): string | undefined {
    const ids = new Set(readTold(state)?.projects.map(({ id }) => id));
    const others = this.state?.projects.filter(({ id }) => ids.has(id)).map(({ env }) => serverOf(env)) ?? [];
    return others.find((one) => one !== null && one !== machineId) ?? undefined;
  }

  private connected(): string[] {
    return [...this.told.keys()].filter((machineId) => !this.parted.has(machineId));
  }

  /** The core on the server is there. */
  ready(machineId: string, state: unknown): void {
    this.sent.delete(machineId);
    this.parted.delete(machineId);
    this.take(machineId, state);
    for (const [projectId, tabId] of this.turned) {
      if (!this.told.get(machineId)?.projects.some(({ id }) => id === projectId)) continue;
      void this.ways.there(machineId, "setActiveTab", [projectId, tabId]).then(() => this.turned.delete(projectId));
    }
    this.share(machineId);
    void this.fulfil(machineId);
    void this.findShells(machineId);
    void this.ways.there(machineId, "getTabStates", []).then((reply) => {
      const states = toldStates.safeParse(reply.ok ? reply.value : undefined);
      if (!states.success) return;
      for (const [tabId, one] of Object.entries(states.data)) {
        // An agent whose shell has ended was cut off, and has not finished.
        const acted = one !== "exited" && this.unheard.has(tabId);
        this.receive(machineId, "tabState", { tabId, state: one, acted });
      }
      for (const [tabId, state] of this.before) {
        if (this.owners.get(tabId) !== machineId) continue;
        this.before.delete(tabId);
        // Its agent has ended with the old core.
        if (BUSY.includes(state)) this.receive(machineId, "tabState", { tabId, state: "exited", acted: false });
        this.tabStates.delete(tabId);
      }
    });
  }

  private async fulfil(machineId: string): Promise<void> {
    const projects = this.told.get(machineId)?.projects ?? [];
    const call = (method: string, args: unknown[]) => this.ways.there(machineId, method, args);
    for (const problem of await fulfil(this.state ?? {}, { machineId, projects, call }))
      this.complain(machineId, problem);
  }

  private complain(machineId: string, problem: string): void {
    this.ways.receive("problem", { message: `${this.nameOf(machineId)}: ${problem}` });
  }

  /** The connection is cut and is being restored. What the user sees stays, as it was last. */
  part(machineId: string): void {
    if (!this.told.has(machineId) || this.parted.has(machineId)) return;
    this.parted.add(machineId);
    this.noteUnheard(machineId);
    this.ways.changed();
  }

  private noteUnheard(machineId: string): string[] {
    const tabs = [...this.tabStates.keys()].filter((tabId) => this.owners.get(tabId) === machineId);
    for (const tabId of tabs) {
      this.before.set(tabId, this.tabStates.get(tabId) ?? "idle");
      const tab = this.state?.tabs.find(({ id }) => id === tabId);
      // Without an agent it was only a command.
      if (this.tabStates.get(tabId) === "working" && tab && agentOf(tab)) this.unheard.add(tabId);
    }
    return tabs;
  }

  gone(machineId: string): void {
    if (this.forget(machineId)) this.ways.changed();
  }

  /** The same without a word to the page, for somebody who is about to tell it the state anyway. */
  forget(machineId: string): boolean {
    this.shells.delete(machineId);
    this.parted.delete(machineId);
    for (const tabId of this.noteUnheard(machineId)) this.tabStates.delete(tabId);
    return this.told.delete(machineId);
  }

  receive(machineId: string, event: string, payload: unknown): void {
    if (event === "state") this.take(machineId, payload);
    if (event === "problem") {
      const problem = toldProblem.safeParse(payload);
      if (problem.success) this.complain(machineId, problem.data.message);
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
      this.before.delete(change.tabId);
    }
    this.ways.receive(event, said as never);
  }

  /** Passes a call of the page on to the core it is for. */
  async call(method: string, args: unknown[]): Promise<Reply> {
    // The own core says that there is no such call.
    if (!isCore(method)) return this.ways.own(method, args);
    const ofAll = this.callAll(method, args);
    if (ofAll) return ofAll;
    if (method === "handOver" && this.state && isBetweenComputers(this.state, args))
      return failed(t().machines.notBetween);
    const machineId = this.ownerOf(method, args);
    this.remember(method, args, machineId);
    return machineId === undefined ? this.callOwn(method, args) : this.callThere(machineId, method, args);
  }

  /** A call in which every computer has its part. */
  private callAll(method: CoreMethod, args: unknown[]): Promise<Reply> | undefined {
    switch (method) {
      case "refreshLimits":
        return this.refreshLimits(args as Parameters<Api["refreshLimits"]>);
      case "discoverAccounts":
        return this.discoverAccounts();
      case "textsSize":
        return this.textsSize();
      case "clearTexts":
        return this.everywhere(method, args);
      case "stopListing":
        return args[0] === undefined ? this.everywhere(method, args) : undefined;
      default:
        return undefined;
    }
  }

  private async callThere(machineId: string, method: CoreMethod, args: unknown[]): Promise<Reply> {
    const isConnected = this.connected().includes(machineId);
    const kept = isWish(method, args, this.state, isConnected) && (await this.keep(machineId, method, args));
    if (kept && (!kept.ok || !isConnected)) return kept;
    if (!isConnected) {
      if (QUIET.has(method)) return { ok: true, value: undefined };
      if (method === "setActiveTab" && this.turnTo(machineId, args)) return this.activate(args[0]);
    }
    return this.askThere(machineId, method, args);
  }

  /** Has the own core hold to what the user wants of a project. */
  private async keep(machineId: string, method: CoreMethod, args: unknown[]): Promise<Reply> {
    const wasConnected = this.connected().includes(machineId);
    // With the connection it would come after the wish and bring the project back.
    if (method === "setProjectInactive" && args[1] === true) this.turned.delete(String(args[0]));
    const kept = await this.ways.own(method, args);
    // The own core has to hear what the server tells next, also if that is the same as before.
    this.sent.delete(machineId);
    const isBack = !wasConnected && this.connected().includes(machineId);
    // It may have been told before the own core knew of this wish. To hear of it twice does no harm.
    if (kept.ok && isBack) void this.ways.there(machineId, method, argsThere(machineId, method, args));
    return kept;
  }

  private async askThere(machineId: string, method: CoreMethod, args: unknown[]): Promise<Reply> {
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
      case "envAfter":
        return typeof second === "string" ? (serverOf(second as EnvId) ?? undefined) : undefined;
      case "look":
        return method === "lookInto" ? byName(second as Named) : this.begun.get(String(first));
      case "account":
        return this.owners.get(String(first));
      case "handOver":
        return method === "handOver" ? byName(first as Named) : this.begun.get(String(first));
      default:
        return undefined;
    }
  }

  /** The calls that go on with it have only its name. */
  private remember(method: CoreMethod, [first]: unknown[], machineId: string | undefined): void {
    if (method !== "lookInto" && method !== "lookAway" && method !== "handOver") return;
    const name = method === "handOver" ? (first as PastConversation).sessionId : String(first);
    if (machineId === undefined || method === "lookAway") this.begun.delete(name);
    else this.begun.set(name, machineId);
  }

  /** To look at another tab the user needs no connection. The server hears of it later. */
  private turnTo(machineId: string, [projectId, tabId]: unknown[]): boolean {
    const told = this.told.get(machineId);
    if (!told?.tabs.some((tab) => tab.id === tabId && tab.projectId === projectId)) return false;
    this.turned.set(String(projectId), String(tabId));
    this.told.set(machineId, this.withTurned(told));
    this.ways.changed();
    return true;
  }

  private withTurned(told: Told): Told {
    const turned = [...this.turned].filter(([projectId, tabId]) =>
      told.tabs.some((tab) => tab.id === tabId && tab.projectId === projectId),
    );
    return { ...told, activeTabs: { ...told.activeTabs, ...Object.fromEntries(turned) } };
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
      // What was read last stays for as long as a connection is being restored.
      [...owners]
        .filter((machineId) => machineId === undefined || !this.parted.has(machineId))
        .map((machineId) => {
          const args = [ids.filter((id) => this.owners.get(id) === machineId), ...rest];
          return machineId === undefined
            ? this.ways.own("refreshLimits", args)
            : this.ways.there(machineId, "refreshLimits", args);
        }),
    );
    return replies.find(({ ok }) => !ok) ?? { ok: true, value: undefined };
  }

  /** This computer and the servers that are connected. */
  private askAll(method: CoreMethod, args: unknown[]): Promise<[Reply, ...Reply[]]> {
    const own = this.ways.own(method, args);
    return Promise.all([own, ...this.connected().map((id) => this.ways.there(id, method, args))]);
  }

  private async everywhere(method: CoreMethod, args: unknown[]): Promise<Reply> {
    const [own, ...replies] = await this.askAll(method, args);
    return replies.find(({ ok }) => !ok) ?? own;
  }

  private async textsSize(): Promise<Reply> {
    const [own, ...replies] = await this.askAll("textsSize", []);
    if (!own.ok) return own;
    // One that does not answer says so elsewhere.
    const sizes = replies.map((reply) => z.number().safeParse(reply.ok && reply.value).data ?? 0);
    return { ok: true, value: sizes.reduce((sum, size) => sum + size, own.value as number) };
  }

  private async discoverAccounts(): Promise<Reply> {
    const own = await this.ways.own("discoverAccounts", []);
    if (!own.ok) return own;
    const { found, skipped } = own.value as Awaited<ReturnType<Api["discoverAccounts"]>>;
    const machines = this.state?.settings.machines ?? [];
    const there = await Promise.all(
      machines.map(async ({ id }) => {
        const reply = this.connected().includes(id) && (await this.ways.there(id, "discoverAccounts", []));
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
    for (const machineId of this.connected()) void this.findShells(machineId);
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

  /** Checked, and with the names of this computer for the page. */
  private replyHere(
    machineId: string,
    method: keyof typeof ANSWERS,
    args: unknown[],
    reply: Reply & { ok: true },
  ): Reply {
    const read = ANSWERS[method].safeParse(reply.value);
    if (!read.success || !this.isItsOwn(machineId, args, read.data)) return failed(t().machines.notUnderstood);
    const owns = (projectId: string) =>
      this.state !== undefined && machineOfProject(this.state, projectId) === machineId;
    return { ok: true, value: namedHere(method, read.data, { machineId, owns }) };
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

  private async show(projectId: unknown): Promise<Reply> {
    const isShown = this.state?.activeProjectId === projectId;
    return isShown ? { ok: true, value: undefined } : this.ways.own("setActiveProject", [projectId]);
  }

  private take(machineId: string, state: unknown): void {
    const told = readTold(state);
    if (!told) return;
    this.told.set(machineId, this.withTurned(told));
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
      if (!reply.ok) this.complain(machineId, reply.error);
    });
  }

  private nameOf(machineId: string): string {
    return this.state?.settings.machines.find(({ id }) => id === machineId)?.name ?? t().machines.unnamed;
  }
}
