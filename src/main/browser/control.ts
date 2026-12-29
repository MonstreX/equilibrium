import { randomUUID } from "node:crypto";
import type { SiteAnswer, SiteRequest } from "@shared/api";
import type { Store } from "../store";

export interface ControlEvents {
  /** Other questions or other driven tabs than before. */
  changed(): void;
  /** The agent has begun or stopped waiting for an answer of the user. */
  waits(agentId: string, waits: boolean): void;
}

/** One answer of an agent, from the user's message to the end of its work. */
interface Turn {
  /** Sites with the answer of the user that holds until the end. */
  sites: Map<string, boolean>;
  /** Browser tabs the agent has used. */
  tabs: Set<string>;
  /** Refuses everything the agent asks for; set when the user has taken the control. */
  stop: AbortController;
}

interface Waiting extends SiteRequest {
  agentId: string;
  answer(allowed: boolean): void;
}

const TAKEN =
  "The user has taken control of the browser. Do not use it any more until their next message; tell them what is left.";
/** An agent that acts between its answers, such as a subagent that goes on, has done with the browser after this time. */
const QUIET_MS = 60_000;

/** Decides what agents may do with the browser. An agent is known by the tab it runs in. */
export class Control {
  private readonly turns = new Map<string, Turn>();
  private readonly waiting = new Map<string, Waiting>();
  /** Agents the user has taken the browser from. It outlives the turn: an agent may begin the next one by itself. */
  private readonly taken = new Set<string>();
  /** Agents whose answer has ended, and when what they do nevertheless is over too. */
  private readonly resting = new Map<string, NodeJS.Timeout | undefined>();

  constructor(
    private readonly store: Store,
    private readonly events: ControlEvents,
  ) {}

  requests(): SiteRequest[] {
    return [...this.waiting.values()].map(({ id, projectId, site, agent }) => ({ id, projectId, site, agent }));
  }

  /** Browser tabs an agent works with at this moment. */
  driven(): string[] {
    const active = [...this.turns.values()].filter(({ stop }) => !stop.signal.aborted);
    return [...new Set(active.flatMap(({ tabs }) => [...tabs]))];
  }

  isWaiting(agentId: string): boolean {
    return [...this.waiting.values()].some((request) => request.agentId === agentId);
  }

  /** Aborted when the user takes the control or the answer ends. */
  signal(agentId: string): AbortSignal {
    return this.turn(agentId).stop.signal;
  }

  /** Sites the agent may work with now. */
  sites(agentId: string): string[] {
    const { allowedSites } = this.store.project(this.store.tab(agentId).projectId);
    const once = [...this.turn(agentId).sites].filter(([, allowed]) => allowed).map(([site]) => site);
    return [...new Set([...allowedSites, ...once])];
  }

  begin(agentId: string, browserTabId: string): void {
    this.signal(agentId).throwIfAborted();
    const { tabs } = this.turn(agentId);
    if (tabs.has(browserTabId)) return;
    tabs.add(browserTabId);
    this.events.changed();
  }

  /** Asks the user about a site that is new for the project. `call`: the agent may stop waiting for the answer. */
  async allow(agentId: string, site: string | null, call?: AbortSignal): Promise<void> {
    const turn = this.turn(agentId);
    turn.stop.signal.throwIfAborted();
    if (site === null || this.sites(agentId).includes(site)) return;
    // An agent that asks again and again must not tire the user into a yes.
    const allowed = turn.sites.get(site) ?? (await this.ask(agentId, site, call));
    turn.stop.signal.throwIfAborted();
    call?.throwIfAborted();
    if (!allowed) throw new Error(`The user has not allowed the browser to be used on ${site}.`);
  }

  answer(requestId: string, answer: SiteAnswer): void {
    const request = this.waiting.get(requestId);
    if (!request) return;
    const { projectId, agentId, site } = request;
    if (answer === "always") {
      const { allowedSites } = this.store.project(projectId);
      if (!allowedSites.includes(site)) this.store.update(() => allowedSites.push(site));
    }
    this.turn(agentId).sites.set(site, answer !== "deny");
    // Several calls of the agent may wait for the same site.
    this.settle((other) => other.agentId === agentId && other.site === site, answer !== "deny");
  }

  /** The user takes the tab back; the agents that use it can do nothing until they get a new message. */
  take(browserTabId: string): void {
    for (const [agentId, { tabs, stop }] of this.turns) {
      if (!tabs.has(browserTabId)) continue;
      this.taken.add(agentId);
      stop.abort(new Error(TAKEN));
      this.settle((request) => request.agentId === agentId, false);
    }
    this.events.changed();
  }

  /** The agent has got a message of the user, so it may use the browser again. */
  userWrote(agentId: string): void {
    // What it was refused belongs to the turn before.
    if (this.taken.delete(agentId)) this.turns.delete(agentId);
  }

  works(agentId: string): void {
    clearTimeout(this.resting.get(agentId));
    this.resting.delete(agentId);
  }

  endTurn(agentId: string): void {
    clearTimeout(this.resting.get(agentId));
    this.resting.set(agentId, undefined);
    const turn = this.turns.get(agentId);
    if (!turn) return;
    this.turns.delete(agentId);
    turn.stop.abort(new Error("The answer has ended."));
    this.settle((request) => request.agentId === agentId, false);
    this.events.changed();
  }

  /** An action has begun or ended. Between two answers nothing else would tell when the agent is done. */
  acts(agentId: string, acts: boolean): void {
    if (!this.resting.has(agentId)) return;
    clearTimeout(this.resting.get(agentId));
    this.resting.set(agentId, acts ? undefined : setTimeout(() => this.endTurn(agentId), QUIET_MS).unref());
  }

  /** The tab of the agent is closed. */
  forget(agentId: string): void {
    this.endTurn(agentId);
    this.resting.delete(agentId);
    this.taken.delete(agentId);
  }

  private turn(agentId: string): Turn {
    let turn = this.turns.get(agentId);
    if (!turn) {
      turn = { sites: new Map(), tabs: new Set(), stop: new AbortController() };
      if (this.taken.has(agentId)) turn.stop.abort(new Error(TAKEN));
      this.turns.set(agentId, turn);
    }
    return turn;
  }

  private ask(agentId: string, site: string, call?: AbortSignal): Promise<boolean> {
    const { projectId, title } = this.store.tab(agentId);
    const id = randomUUID();
    // The program of the agent has given up waiting: an answer would change nothing any more.
    const withdraw = () => this.settle((request) => request.id === id, false);
    const answered = new Promise<boolean>((answer) => {
      const isFirst = !this.isWaiting(agentId);
      this.waiting.set(id, { id, projectId, site, agent: title, agentId, answer });
      this.events.changed();
      if (isFirst) this.events.waits(agentId, true);
      call?.addEventListener("abort", withdraw, { once: true });
      if (call?.aborted) withdraw();
    });
    return answered.finally(() => call?.removeEventListener("abort", withdraw));
  }

  private settle(which: (request: Waiting) => boolean, allowed: boolean): void {
    const settled = [...this.waiting.values()].filter(which);
    for (const { id } of settled) this.waiting.delete(id);
    if (settled.length === 0) return;
    this.events.changed();
    for (const agentId of new Set(settled.map((request) => request.agentId))) {
      if (!this.isWaiting(agentId)) this.events.waits(agentId, false);
    }
    for (const { answer } of settled) answer(allowed);
  }
}
