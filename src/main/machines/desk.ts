import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import type { BrowserAgentsState, Events } from "@shared/api";
import { isWindows, serverOf } from "@shared/env";
import type { Machine as About, MachineQuestion, MachineStage, MachineState } from "@shared/machines";
import { currentLanguage, t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import type { Order, Outcome } from "../browser/orders";
import { host } from "../env/host";
import { configuredHosts, connectSsh, findSsh, freePort, keyProblem } from "../env/ssh";
import type { MachineMethod, Reply, WindowHandlers } from "../ipc/dispatch";
import { MachineBrowser } from "./browser";
import { LoginPorts, whyNotThrough } from "./login-ports";
import { Machine, type Tools } from "./machine";
import { NodeFiles } from "./node-files";
import { MachineProjects } from "./projects";
import { Questions } from "./questions";

/** Longer than a core needs for its ordinary end. */
const STOP_MS = 35_000;

export interface Place {
  dataDir: string;
  /** The archive with the core for a server, see `scripts/machine.ts`. */
  archive: string;
  /** `resources/ssh/ask.cjs`. */
  askScript: string;
  /** Name of the folder with the state on a machine: the installed app and the one in work must not share it. */
  data: string;
  load(url: string, signal: AbortSignal): Promise<Response>;
}

export interface DeskEvents {
  states(states: MachineState[]): void;
  questions(questions: MachineQuestion[]): void;
  /** Something the page has to know, checked. */
  receive<K extends keyof Events>(event: K, payload: Events[K]): void;
  /** The tabs of a machine have changed: the state is to be put together anew. */
  changed(): unknown;
  /** The way to the own core. */
  own(method: string, args: unknown[]): Promise<Reply>;
  tell(machineId: string, projects: Project[]): void;
  /** The pages of the built-in browser, for the agents on the servers. */
  pages: {
    perform(order: Order): unknown;
    cancel(orderId: string): void;
    release(tabId: string): void;
    /** What the agents on the servers do in it has changed, see `browserAgents`. */
    changed(): void;
  };
  /** The core on the machine with this name hangs. */
  hangs(problem: "silent" | "ending", machine: string): Promise<"wait" | "end">;
}

async function sumOf(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest("hex").slice(0, 24);
}

/** After a cut the app comes back through these by itself. */
const RESTORING = new Set<MachineStage>(["waiting", "connecting", "installing"]);

const isSameWay = (a: About, b: About): boolean =>
  a.address === b.address && a.login === b.login && a.keyFile === b.keyFile;

/** All servers of the settings, in the process with the window. */
export class MachinesDesk {
  private readonly machines = new Map<string, Machine>();
  /** Servers that are reached in another way since then, but not joined yet. A core may still run there. */
  private readonly changed = new Set<string>();
  /** Servers whose core another one of the list has just taken, because both are the same. */
  private readonly robbed = new Set<string>();
  private readonly questions: Questions;
  private readonly nodes: NodeFiles;
  private asked: MachineQuestion[] = [];
  private stopsWithApp = false;
  private hasBegun = false;
  private listed: About[] = [];
  private readonly projects: MachineProjects;
  private readonly browser: MachineBrowser;
  private readonly logins = new LoginPorts();

  constructor(
    private readonly place: Place,
    private readonly events: DeskEvents,
  ) {
    this.projects = new MachineProjects({
      ...{ own: events.own, tell: events.tell, changed: events.changed, receive: events.receive },
      there: (id, method, args) => {
        const reply = this.machines.get(id)?.call(method, args);
        return reply ?? Promise.resolve({ ok: false, error: t().machines.notConnected(this.nameOf(id)) });
      },
    });
    this.browser = new MachineBrowser({
      ofTab: (tabId) => this.projects.serverOfTab(tabId),
      ofProject: (projectId) => this.projects.serverOf(projectId),
      tell: (id, method, ...args) => this.machines.get(id)?.tell(method, args),
      perform: (order) => events.pages.perform(order),
      cancel: (orderId) => events.pages.cancel(orderId),
      release: (tabId) => events.pages.release(tabId),
      changed: () => events.pages.changed(),
    });
    this.nodes = new NodeFiles(join(place.dataDir, "machines"), place.load);
    this.questions = new Questions(place.askScript, (questions) => {
      this.asked = questions;
      events.questions(questions);
    });
  }

  /** Takes what the own core says and returns the state for the page, with everything on the machines. */
  follow(own: AppState): AppState {
    this.compare(own);
    if (!this.hasBegun) {
      this.hasBegun = true;
      this.begin(own).catch((error: Error) => this.events.receive("problem", { message: error.message }));
    }
    const state = this.projects.follow(own);
    return { ...state, tabs: this.logins.follow(state.tabs) };
  }

  /** A call of the page for any core. */
  async call(method: string, args: unknown[]): Promise<Reply> {
    const asks = method === "answerSite" ? this.browser.whoAsks(args[0]) : undefined;
    if (asks !== undefined) return this.machines.get(asks)?.call(method, args) ?? { ok: true, value: undefined };
    if (method === "changeLogin") return this.changeLogin(args);
    const reply = await this.projects.call(method, args);
    if (method !== "browserAgents" || !reply.ok) return reply;
    return { ok: true, value: this.browserAgents(reply.value as BrowserAgentsState) };
  }

  /** The port has to be there before the agent shows its page; if it cannot be, the login that runs goes on. */
  private async changeLogin(args: unknown[]): Promise<Reply> {
    const tabId = String(args[0]);
    const id = this.projects.serverOfTab(tabId);
    const machine = id === undefined ? undefined : this.machines.get(id);
    if (id !== undefined && machine && args[1] === true) {
      try {
        await this.logins.start(tabId, id, this.nameOf(id), machine);
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    }
    const reply = await this.projects.call("changeLogin", args);
    // What has failed changes nothing: neither a login that was to go through the browser, nor one that still does.
    if (reply.ok !== (args[1] === true)) this.logins.end(tabId);
    this.events.changed();
    return reply;
  }

  /** What agents do in the browser, those of this computer and those of the servers. */
  browserAgents(own: BrowserAgentsState): BrowserAgentsState {
    return this.browser.all(own);
  }

  /** An order for a page is done; `false` if it came from this computer. */
  orderDone(orderId: string, outcome: Outcome): boolean {
    return this.browser.done(orderId, outcome);
  }

  /** Tells the core that has the tab something about its page; `false` if that is the one of this computer. */
  tellOwner(tabId: string, method: "pageAt" | "pageOpens", args: unknown[]): boolean {
    const id = this.projects.serverOfTab(tabId);
    if (id === undefined) return false;
    this.machines.get(id)?.tell(method, args);
    return true;
  }

  /** The pages of a project on a server come through its connection, or not at all. */
  through(projectId: string): { port?: number } | null {
    const id = this.projects.serverOf(projectId);
    return id === undefined ? null : { port: this.machines.get(id)?.socks };
  }

  /** The app has started: machines with projects are joined by themselves. */
  private async begin({ projects, settings }: AppState): Promise<void> {
    const used = new Set(projects.map(({ env }) => serverOf(env)));
    const machines = settings.machines.filter(({ id }) => used.has(id));
    if (machines.length === 0) return;
    const tools = await this.tools();
    for (const about of machines) (this.machines.get(about.id) ?? this.add(about, tools)).rejoin();
  }

  /**
   * The list in the settings has changed, perhaps. A machine that is not there any more, or is reached in another way, is
   * left alone, and what its connection still says until its end counts no more.
   */
  private compare({ settings }: AppState): void {
    this.listed = settings.machines;
    this.stopsWithApp = settings.machinesStop;
    const listed = new Map(settings.machines.map((one) => [one.id, one]));
    for (const [id, machine] of this.machines) {
      const about = listed.get(id);
      if (about && isSameWay(about, machine.about)) {
        machine.about = about;
        continue;
      }
      this.machines.delete(id);
      if (machine.mayRun) this.changed.add(id);
      this.browser.lost(id);
      this.projects.forget(id);
      machine.disconnect();
      this.events.states(this.states());
    }
  }

  /** The project is on a server, so no program of this computer reaches its files. */
  isAway(projectId: string): boolean {
    return this.projects.serverOf(projectId) !== undefined;
  }

  handlers(): Omit<Pick<WindowHandlers, MachineMethod>, "pickKeyFile"> {
    return {
      machineStates: () => this.states(),
      machineQuestions: () => this.asked,
      machineHosts: configuredHosts,
      connectMachine: async (id) => {
        // The page may have added it a moment ago, and the news of the own core come a little later than its answer.
        const own = await this.events.own("getState", []);
        if (own.ok) this.compare(own.value as AppState);
        const about = this.listed.find((one) => one.id === id);
        if (!about) return;
        const tools = await this.tools();
        // Asked for twice, it is the same machine.
        (this.machines.get(id) ?? this.add(about, tools)).connect();
      },
      disconnectMachine: (id) => this.machines.get(id)?.disconnect(),
      stopMachine: async (id) => {
        const machine = this.machines.get(id);
        await machine?.quit(STOP_MS);
        machine?.disconnect();
      },
      replaceCore: (id) => this.machines.get(id)?.replace(),
      answerMachine: (questionId, answer) => this.questions.answer(questionId, answer),
    };
  }

  /** This computer has slept, and its connections may be gone without a word. */
  wake(): void {
    for (const machine of this.machines.values()) machine.wake();
  }

  /** Two names for one server would take its core from each other, so the first one keeps it. */
  private refuses(id: string, state: AppState): string | undefined {
    const other = this.projects.sameAs(id, state);
    if (other === undefined) return undefined;
    this.robbed.add(other);
    this.giveBack(other);
    return t().machines.same(this.nameOf(other));
  }

  /** The first one hears a moment later that its core was taken. */
  private giveBack(id: string): void {
    const machine = this.machines.get(id);
    if (machine?.stage === "online") return;
    if (this.robbed.delete(id) && machine?.stage === "taken") setImmediate(() => machine.connect());
  }

  /**
   * The app ends. By the settings the cores on the machines go on or end with it. Returns the names of the machines whose
   * cores should have ended but could not be reached.
   */
  async close(): Promise<string[]> {
    const machines = [...this.machines.values()];
    const left: string[] = [];
    this.questions.refuseAll();
    this.logins.close();
    if (this.stopsWithApp) {
      await Promise.all(machines.map((one) => one.quit(STOP_MS).catch(() => left.push(one.about.name))));
    }
    // Nobody has asked for the new way yet, and it may lead to another server.
    if (this.stopsWithApp) {
      for (const { id, name } of this.listed) if (this.changed.has(id)) left.push(name);
    }
    for (const machine of machines) machine.disconnect();
    this.questions.close();
    return left;
  }

  /** Windows ends and waits for nobody: the machines that are connected get the word, but nobody hears an answer. */
  ending(): void {
    if (!this.stopsWithApp) return;
    for (const one of this.machines.values()) {
      if (one.stage === "online") one.quit(STOP_MS).catch(() => undefined);
    }
  }

  private nameOf(id: string): string {
    return this.listed.find((one) => one.id === id)?.name ?? t().machines.unnamed;
  }

  private states(): MachineState[] {
    return [...this.machines.values()].map(({ about, stage, problem, noPages, progress }) => ({
      ...{ id: about.id, stage },
      ...(problem === undefined ? {} : { problem }),
      ...(noPages === undefined ? {} : { noPages }),
      ...(progress === undefined ? {} : { progress }),
    }));
  }

  private add(about: About, tools: Tools): Machine {
    const { id } = about;
    const isCurrent = () => this.machines.get(id) === machine;
    const machine: Machine = new Machine(about, tools, {
      changed: (stage) => {
        if (!isCurrent()) return;
        if (stage !== "online") this.browser.lost(id);
        if (RESTORING.has(stage)) this.projects.part(id);
        else if (stage !== "online") this.projects.gone(id);
        this.passesNothing(machine);
        this.events.states(this.states());
        this.giveBack(id);
      },
      progressed: () => {
        if (isCurrent()) this.events.states(this.states());
      },
      refuses: (state) => (isCurrent() ? this.refuses(id, state) : undefined),
      ready: (state) => {
        if (!isCurrent()) return;
        this.projects.ready(id, state);
        // Agents may have gone on meanwhile, and one may wait for a word about a site.
        void machine.call("browserAgents", []).then((reply) => {
          if (isCurrent() && reply.ok) this.browser.told(id, reply.value);
        });
      },
      receive: (event, payload) => {
        if (isCurrent() && !this.browser.receive(id, event, payload)) this.projects.receive(id, event, payload);
      },
      hangs: (problem) => this.events.hangs(problem, machine.about.name),
    });
    machine.mayRun = this.changed.delete(id);
    this.machines.set(id, machine);
    return machine;
  }

  /** A login that goes through the browser cannot go on in this way. */
  private passesNothing({ about, noPages }: Machine): void {
    if (noPages === undefined || !this.logins.blocked(about.id)) return;
    this.events.receive("problem", { message: whyNotThrough(about.name, noPages) });
    this.events.changed();
  }

  private async tools(): Promise<Tools> {
    const ssh = findSsh();
    if (!ssh) throw new Error(isWindows(host.env) ? t().machines.noSshWindows : t().machines.noSsh);
    const { archive, data } = this.place;
    const build = await sumOf(archive).catch(() => {
      throw new Error(t().machines.noArchive(archive));
    });
    return {
      connect: (way, line, ask) => connectSsh(ssh, way, line, ask),
      ...{ keyProblem, freePort },
      questions: this.questions,
      files: { app: archive, node: (cpu, loaded) => this.nodes.get(cpu, loaded) },
      boot: () => ({ build, folder: ".equilibrium", data, language: currentLanguage() }),
    };
  }
}
