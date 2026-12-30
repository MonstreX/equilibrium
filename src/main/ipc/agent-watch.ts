import { accountFor, agentOf, NO_PROJECT, shellEnv } from "@shared/accounts";
import { FIRST_AGENT } from "@shared/agents";
import type { EnvId, ProviderId, TerminalTab } from "@shared/types";
import { accountsOf, agentWith } from "../agents";
import type { OpenConversation, TerminalPart } from "../agents/module";
import { realPath, samePlace } from "../env/folders";
import type { Store } from "../store";
import type { ShownConversation } from "../terminal/output";

/** One agent names its conversation in the title of the terminal, the other keeps records about its processes. */
const { id: TITLED } = agentWith("findShown");
const { id: RECORDED, part: records } = agentWith("records");
/** The agent writes its file a moment after it has named the window. */
const LOOK_AFTER_MS = 1000;
const ATTEMPTS = 4;
/** The app does not wait longer than this at its end. */
const LAST_LOOK_MS = 3000;
/** Windows ends programs in any order, so an agent may be gone a moment before the app hears of the shutdown. */
const JUST_ENDED_MS = 10_000;

interface Look {
  state: "waiting" | "looking" | "done";
  /** The agent has shown itself during the look. */
  again: boolean;
  timer?: NodeJS.Timeout;
}

export type FindThread = Required<TerminalPart>["findShown"];

interface Found {
  sessionId: string;
  cwd: string;
  accountId?: string;
}

/** Those of the processes that belong to a tab, as `pid:start`, see `processesOfTab`. */
export type FindProcesses = (env: EnvId, tabId: string, pids: number[]) => Promise<string[]>;

/**
 * Remembers which conversation is open in every terminal, also if the user has started the agent by hand or has changed
 * the conversation inside of it. After a failure or a restart of the app the tab goes on with it.
 */
export class AgentWatch {
  /** Tabs where an agent runs, with the last look for its conversation. */
  private readonly present = new Map<string, Look>();
  /** Accounts these agents were started under. A switch does not touch an agent the user has typed. */
  private readonly accounts = new Map<string, string | undefined>();
  /** Conversations of Codex as its titles name them. Of Claude Code there are records, see `TerminalPart`. */
  private readonly titles = new Map<string, string>();
  /** Tabs where the user has started an agent after the one the tab was opened for. */
  private readonly byHand = new Set<string>();
  /** What the tabs have told during a pause. */
  private missed: Map<string, boolean> | undefined;
  /** What the tabs remembered of agents that have ended, with the time of the end. */
  private readonly ended = new Map<string, Pick<TerminalTab, "running" | "context"> & { at: number }>();
  /** Tabs that remember such an agent again, because Windows may have ended it, with the time of its end. */
  private readonly restored = new Map<string, number>();
  private sealed = false;

  constructor(
    private readonly store: Store,
    private readonly findProcesses: FindProcesses,
    private readonly findThread: FindThread,
  ) {
    // No shell of the last run is left.
    for (const tab of store.state.tabs) if (tab.kind === "terminal") delete tab.agentEnded;
  }

  /** Codex has named its conversation and the filling of its context. */
  shown(tabId: string, { id, context }: ShownConversation): void {
    const first = !this.titles.has(tabId);
    this.titles.set(tabId, id);
    const tab = this.terminal(tabId);
    if (!tab) return;
    // Until now this agent has not said which one it is.
    if (first && this.present.has(tabId)) this.startedUnder(tab);
    if (context !== undefined && context !== tab.context) this.store.update(() => (tab.context = context));
  }

  /** Codex names itself in its title a moment after its start. */
  private providerIn(tab: TerminalTab): ProviderId {
    if (this.titles.has(tab.id)) return TITLED;
    // The app itself starts the one the tab remembers.
    return this.byHand.has(tab.id) ? RECORDED : (agentOf(tab) ?? RECORDED);
  }

  private startedUnder(tab: TerminalTab): void {
    this.accounts.set(tab.id, accountFor(this.store.state, tab, this.providerIn(tab))?.id);
  }

  /** An agent in the tab has said something about its state, or it has ended. */
  changed(tabId: string, runs: boolean): void {
    if (this.missed) {
      this.missed.set(tabId, runs);
      return;
    }
    if (runs) {
      this.begun(tabId);
      const look = this.present.get(tabId);
      const begins = look ? undefined : this.terminal(tabId);
      if (begins) this.startedUnder(begins);
      if (!look || look.state === "done") this.plan(tabId, 1);
      // The conversation may have changed since this look has read the record.
      else if (look.state === "looking") look.again = true;
      return;
    }
    const ends = this.present.has(tabId);
    this.interrupted(tabId);
    const tab = this.terminal(tabId);
    if (!tab || (!ends && !tab.running && tab.context === undefined)) return;
    const { running, context } = tab;
    this.ended.set(tabId, { running, context, at: Date.now() });
    this.store.update(() => {
      delete tab.running;
      delete tab.context;
      if (ends && tab.agent) tab.agentEnded = true;
    });
  }

  private begun(tabId: string): void {
    const tab = this.terminal(tabId);
    if (!tab?.agentEnded) return;
    this.byHand.add(tabId);
    this.store.update(() => {
      delete tab.agentEnded;
    });
  }

  /** The agent that runs in the tab, with the account it works under. */
  running(tabId: string): { provider: ProviderId; accountId?: string } | undefined {
    const tab = this.present.has(tabId) ? this.terminal(tabId) : undefined;
    return tab && { provider: this.providerIn(tab), accountId: this.accounts.get(tabId) };
  }

  /** The agent is gone together with its shell, but not by a decision of the user: the tab will go on with it. */
  interrupted(tabId: string): void {
    // What it has said during a pause is about an agent that is no longer there.
    this.missed?.delete(tabId);
    clearTimeout(this.present.get(tabId)?.timer);
    this.present.delete(tabId);
    this.accounts.delete(tabId);
    this.titles.delete(tabId);
    this.byHand.delete(tabId);
  }

  /** While Windows shuts down, it ends agents in any order; that must not look as if the user had ended them. */
  pause(): void {
    if (this.missed) {
      // Announced again, so the first shutdown was refused.
      this.takeBack((at) => Date.now() - at > JUST_ENDED_MS);
      return;
    }
    this.missed = new Map();
    for (const [tabId, { at, running, context }] of this.ended) {
      const tab = this.terminal(tabId);
      if (!tab || !running || tab.running || this.present.has(tabId) || Date.now() - at > JUST_ENDED_MS) continue;
      this.store.update(() => Object.assign(tab, { running, context }));
      this.restored.set(tabId, at);
    }
    this.ended.clear();
  }

  /** These agents were ended by the user after all. */
  private takeBack(which: (at: number) => boolean): void {
    for (const [tabId, at] of this.restored) {
      if (!which(at)) continue;
      this.restored.delete(tabId);
      const tab = this.terminal(tabId);
      this.store.update(() => {
        delete tab?.running;
        delete tab?.context;
      });
    }
  }

  /** The shutdown was refused, so what has ended meanwhile was ended by the user. */
  resume(): void {
    if (this.sealed) return;
    const { missed } = this;
    this.missed = undefined;
    this.takeBack(() => true);
    for (const [tabId, runs] of missed ?? []) this.changed(tabId, runs);
    // A look that has ended during the pause has not remembered anything.
    if (missed) for (const tabId of [...this.present.keys()]) this.changed(tabId, true);
    // These ends are older than they look now.
    this.ended.clear();
  }

  /** The app or Windows ends the agents now, and nothing they say counts any more. */
  seal(): void {
    this.pause();
    this.sealed = true;
  }

  /**
   * Not every shell marks its prompts and so tells that an agent has ended; then its process is gone. Without `tabIds`
   * all tabs are looked at.
   */
  async verify(tabIds?: string[]): Promise<void> {
    const known = [...this.present].filter(([id, { state }]) => {
      const tab = !tabIds || tabIds.includes(id) ? this.terminal(id) : undefined;
      // Without records of the processes the prompts and the shell tell that it has ended.
      return state === "done" && tab?.running && this.providerIn(tab) === RECORDED;
    });
    await Promise.all(
      known.map(async ([tabId, before]) => {
        const found = await this.look(tabId).catch(notKnown);
        // A look that has failed says nothing about the agent, and an old one nothing about a new agent.
        if (found === false && !this.missed && this.present.get(tabId) === before) this.changed(tabId, false);
      }),
    );
  }

  /** The last look before the app ends the agents itself. An ordinary end means that Windows does not shut down. */
  async close(): Promise<void> {
    this.resume();
    await this.lastLook();
    this.ended.clear();
    this.seal();
  }

  /** Before the agents of these tabs, or all, are ended: one the user has ended must not go on later. */
  async lastLook(tabIds?: string[]): Promise<void> {
    await Promise.race([this.verify(tabIds), new Promise((resolve) => setTimeout(resolve, LAST_LOOK_MS))]);
  }

  /** Finds the conversation that is open in the tab and remembers it. Returns false if there is none. */
  async look(tabId: string): Promise<boolean> {
    const tab = this.terminal(tabId);
    if (!tab) return true;
    const env = shellEnv(tab.shell);
    const title = this.titles.get(tabId);
    if (title && isKnown(tab, title)) return true;
    const provider = title ? TITLED : RECORDED;
    const found = await (title ? this.findCodex(env, tabId, title) : this.find(env, tabId));
    if (!found) return false;
    const project = this.store.project(tab.projectId);
    const atHome =
      tab.agent?.provider === provider &&
      env === project.env &&
      samePlace(env, await realPath(env, found.cwd), await realPath(env, project.path));
    // Another conversation may have been opened meanwhile, also by another agent.
    if (this.titles.get(tabId) !== title) return false;
    if (!this.missed && this.present.has(tabId) && this.terminal(tabId)) {
      // Some shells keep the profile they were started with, whatever account the tab has now.
      this.accounts.set(tabId, found.accountId);
      this.remember(tab, provider, found, atHome);
    }
    return true;
  }

  private plan(tabId: string, attempt: number): void {
    const look: Look = { state: "waiting", again: false };
    const run = async () => {
      look.state = "looking";
      const found = await this.look(tabId).catch(notKnown);
      if (this.present.get(tabId) !== look) return;
      look.state = "done";
      if (look.again) this.plan(tabId, 1);
      // Codex saves a conversation with its first message, and then its title changes.
      else if (!found && attempt < ATTEMPTS && !this.titles.has(tabId)) this.plan(tabId, attempt + 1);
    };
    look.timer = setTimeout(() => void run(), LOOK_AFTER_MS * attempt);
    this.present.set(tabId, look);
  }

  /** The tab may be closed at any moment. */
  private terminal(tabId: string): TerminalTab | undefined {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    // Nobody goes on with a conversation from a login in the settings.
    return tab?.kind === "terminal" && tab.projectId !== NO_PROJECT ? tab : undefined;
  }

  private async findCodex(env: EnvId, tabId: string, title: string): Promise<Found | undefined> {
    const accountId = this.accounts.get(tabId);
    const profile = this.store.state.accounts.find(({ id }) => id === accountId)?.dir ?? null;
    const thread = await this.findThread(env, profile, title);
    return thread && { ...thread, accountId };
  }

  private async find(env: EnvId, tabId: string): Promise<(OpenConversation & Found) | undefined> {
    const accounts = this.store.state.accounts.filter(
      (account) => account.env === env && account.provider === RECORDED,
    );
    const main = await accountsOf(RECORDED).main(env);
    // The main profile may be off the list.
    const profiles = new Map([[main, undefined], ...accounts.map(({ id, dir }) => [dir ?? main, id] as const)]);
    const found = await Promise.all(
      [...profiles].map(async ([profile, accountId]) => ({ accountId, ...(await records(env, profile)) })),
    );
    const open = found.flatMap(({ accountId, open }) => open.map((one) => ({ ...one, accountId })));
    const unread = found.flatMap((record) => record.unread);
    const pids = [...open.map(({ pid }) => pid), ...unread];
    if (pids.length === 0) return undefined;
    const processes = await this.findProcesses(env, tabId, pids);
    const here = open.find(({ pid, start }) => processes.includes(`${pid}:${start}`));
    const secret = unread.find((pid) => processes.some((process) => process.startsWith(`${pid}:`)));
    if (!here && secret) throw new Error(`The record of the process ${secret} cannot be read.`);
    return here;
  }

  private remember(tab: TerminalTab, provider: ProviderId, { sessionId, cwd }: Found, atHome: boolean): void {
    if (atHome && tab.agent) {
      const { agent } = tab;
      if (agent.sessionId === sessionId && !tab.running) return;
      this.store.update(() => {
        agent.sessionId = sessionId;
        delete tab.running;
      });
      return;
    }
    if (tab.running?.sessionId === sessionId && tab.running.cwd === cwd) return;
    this.store.update(() => {
      tab.running = { sessionId, cwd, ...(provider === FIRST_AGENT ? {} : { provider }) };
    });
  }
}

/** Whether the tab already remembers the conversation that begins with `shown`. */
function isKnown({ running, agent }: TerminalTab, shown: string): boolean {
  const { provider, sessionId } = running ?? agent ?? {};
  return provider === TITLED && sessionId?.startsWith(shown) === true;
}

function notKnown(error: Error): undefined {
  console.error(`The conversation of a tab is not known: ${error.message}`);
}
