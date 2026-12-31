import { randomUUID } from "node:crypto";
import {
  accountFor,
  accountOf,
  accountOfTab,
  accountsOf,
  agentOf,
  NO_PROJECT,
  ownAccounts,
  shellEnv,
} from "@shared/accounts";
import { aboutAgent, agentsOn, agentsWithAccounts, usualAgent } from "@shared/agents";
import type { SwitchResult } from "@shared/api";
import { isHost, usualShell } from "@shared/env";
import { ownProjects } from "@shared/machines";
import type { AfterLogin, LoginResult } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, ChatTab, EnvId, Project, ProviderId, Tab, TabState, TerminalTab } from "@shared/types";
import type { LimitReader } from "../accounts/limits";
import { createAccount, discoverAccounts, discoverOnce, endSearch } from "../accounts/profiles";
import type { TabFolders } from "../accounts/status";
import { accountsOf as partsOf } from "../agents";
import type { Chats } from "../chat/chats";
import { host } from "../env/host";
import { listDistros } from "../env/run";
import type { Store } from "../store";
import type { Terminals } from "../terminal/terminals";
import { checkAgent } from "./agent-checks";
import type { Handlers } from "./dispatch";
import { isAwake } from "./searches";
import { openTerminalTab } from "./tabs";

/** A merge that takes longer goes on at the next switch, see `shareFolder`. */
const SETTLE_MS = 10_000;
/** The shell of a terminal has ended, and with it whatever was to run there. */
const isGone = (state: TabState | undefined) => state === "exited" || state === "error";

/** A tab that was opened for an agent has no use for accounts of the other one. */
function mayUse(tab: Tab, provider: ProviderId): boolean {
  if (tab.kind === "chat") return tab.provider === provider;
  return tab.kind === "terminal" && (tab.agent?.provider ?? provider) === provider;
}

/** Joins accounts, terminals and projects: what happens when an account is added, chosen or removed. */
export class AccountDesk {
  private readonly working = new Set<string>();
  /** Tabs where the login has not ended yet; later they are ordinary terminals. */
  private readonly logins = new Set<string>();
  /** Tabs whose login has ended without an error. What the user types there later says nothing about it. */
  private readonly loggedIn = new Set<string>();
  /** Places for a copy the user has been asked about, by account and project. */
  private readonly backups = new Map<string, string>();
  /** Accounts and projects with a switch under way: two merges of one profile would spoil each other. */
  private readonly switching = new Map<string, Promise<unknown>>();

  constructor(
    private readonly store: Store,
    private readonly terminals: Terminals,
    private readonly chats: Chats,
    private readonly limits: LimitReader,
    private readonly folders: TabFolders,
    /** The agent in a terminal with the account it was started under. */
    private readonly agentIn: (tabId: string) => { provider?: ProviderId; accountId?: string } | undefined,
    private readonly tell: (message: string) => void,
  ) {}

  /** Finds the user's profiles if none are known yet, and brings the limits up to date. */
  async start(): Promise<void> {
    const projects = ownProjects(this.store.state.projects);
    await discoverOnce(this.store, host.env);
    // This version may look for more than the one the projects were added with. A system that does not answer now is
    // asked again at the next start, and one that is stopped is not started for this.
    const others = new Set(projects.map(({ env }) => env).filter((env) => !isHost(env)));
    const search = async (env: EnvId) => ((await isAwake(env)) ? discoverOnce(this.store, env) : undefined);
    const searches = await Promise.allSettled([...others].map(search));
    for (const search of searches) if (search.status === "rejected") console.error(String(search.reason));
    const { state } = this.store;
    const used = [
      ...projects.map((project) => accountOf(state, project, usualAgent(project, state.settings))),
      ...state.tabs.map((tab) =>
        tab.kind === "terminal" || tab.kind === "chat" ? accountOfTab(state, tab) : undefined,
      ),
    ];
    this.refresh([...new Set(used.flatMap((account) => account?.id ?? []))]);
  }

  async projectAdded(project: Project): Promise<void> {
    await discoverOnce(this.store, project.env);
    const { state } = this.store;
    const account = accountOf(state, project, usualAgent(project, state.settings));
    if (account) this.refresh([account.id]);
  }

  /** The limits change after a login and after every answer of an agent. */
  tabState(tabId: string, state: TabState): void {
    const worked = this.working.delete(tabId);
    if (state === "working") this.working.add(tabId);
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind === "terminal" && (isGone(state) || (worked && state === "idle"))) this.wayEnds(tab);
    if (!worked || state !== "idle" || !tab) return;
    const isLogin = this.logins.delete(tabId);
    if (isLogin && !this.terminals.hasFailed(tabId)) this.loggedIn.add(tabId);
    this.findLogin(tab).catch((error: Error) => console.error(error.message));
    if (tab.kind !== "terminal") return;
    const account = tab.login || tab.agent ? accountOfTab(this.store.state, tab) : undefined;
    if (account) this.refresh([account.id], isLogin);
  }

  /** With the command of a login its way through the browser is over, too: the app closes the port for it then. */
  private wayEnds({ id, next }: TerminalTab): void {
    if (!next?.byBrowser || !this.logins.has(id)) return;
    this.store.update(() => {
      delete next.byBrowser;
    });
  }

  /** An agent has answered under an account that is not on the list: the user may have logged in just now. */
  private async findLogin(tab: Tab): Promise<void> {
    const { store } = this;
    const provider = agentOf(tab);
    if ((tab.kind !== "terminal" && tab.kind !== "chat") || !provider) return;
    if (!agentsWithAccounts().includes(provider) || accountFor(store.state, tab, provider)) return;
    const env = tab.kind === "terminal" ? shellEnv(tab.shell) : store.project(tab.projectId).env;
    await discoverOnce(store, env, [provider]);
    const found = accountFor(store.state, tab, provider);
    if (found) this.refresh([found.id]);
  }

  /** Nobody has asked for these limits, so a failure is no reason for a message: the last ones stay. */
  private refresh(ids: string[], force = false): void {
    const { accounts, settings } = this.store.state;
    const wanted = agentsOn(settings);
    const isOn = (id: string) => accounts.some((account) => account.id === id && wanted.includes(account.provider));
    this.limits.refresh(ids.filter(isOn), force).catch((error: Error) => console.error(error.message));
  }

  /** Without those in systems of WSL that do not run: only the user starts such a system. */
  private async awake(ids: string[]): Promise<string[]> {
    const accounts = this.store.state.accounts.filter(({ id }) => ids.includes(id));
    const envs = [...new Set(accounts.map(({ env }) => env))];
    const running = await Promise.all(envs.map(async (env) => ((await isAwake(env)) ? [env] : [])));
    return accounts.filter(({ env }) => running.flat().includes(env)).map(({ id }) => id);
  }

  handlers() {
    const { store } = this;
    return {
      discoverAccounts: () => this.search(),
      addAccount: ({ provider, env, name }) => createAccount(store, { provider, env, name }, this.tell),
      updateAccount: (id, { name, letters, color }) => {
        const account = store.account(id);
        store.update(() => {
          if (name !== undefined) Object.assign(account, { name, renamed: true });
          if (letters !== undefined) account.letters = letters || undefined;
          if (color !== undefined) account.color = color || undefined;
        });
      },
      removeAccount: (id) => this.remove(id),
      openLogin: (env, who) => {
        const { state } = store;
        const open = state.tabs.find(({ projectId }) => projectId === NO_PROJECT);
        // The window shows one at a time.
        if (open) return open;
        const purpose = { ...this.loginOf(env, { ...who, view: "chat" }), projectId: NO_PROJECT };
        const tab: Tab = { id: randomUUID(), kind: "terminal", shell: usualShell(env), ...purpose };
        store.update(() => state.tabs.push(tab));
        return this.beginLogin(tab);
      },
      loginFor: (projectId, next) => {
        const { env } = store.project(projectId);
        const { title, ...purpose } = this.loginOf(env, next);
        return this.beginLogin(openTerminalTab(store, projectId, usualShell(env), title, purpose));
      },
      checkLogin: (tabId) => this.checkLogin(tabId),
      changeLogin: (tabId, byBrowser) => this.changeLogin(tabId, byBrowser),
      forgetNext: (tabId) => {
        const tab = store.tab(tabId);
        store.update(() => {
          if (tab.kind === "terminal") delete tab.next;
        });
      },
      refreshLimits: async (ids, force) => {
        if (force) await this.limits.refresh(ids, force);
        else this.refresh(await this.awake(ids));
      },
      switchAccount: async (projectId, accountId, options) => {
        return this.alone(projectId, accountId, () => this.switch(projectId, accountId, options ?? {}));
      },
      shareAccount: (projectId, accountId, options) => this.shareWith(projectId, accountId, options?.merge),
    } satisfies Partial<Handlers>;
  }

  async shareWith(projectId: string, accountId: string, merge?: boolean): Promise<SwitchResult> {
    const [project, account] = [this.store.project(projectId), this.store.account(accountId)];
    const shared = await this.alone(projectId, accountId, () => this.share(project, account, merge));
    if (shared.status === "ok") this.refresh([accountId]);
    return shared;
  }

  /** Does `work` after the change that is under way in this project or for this account, and as the only one. */
  async whenFree(projectId: string, accountId: string, work: () => Promise<void>): Promise<void> {
    const underWay = () => this.switching.get(accountId) ?? this.switching.get(projectId);
    while (underWay()) await underWay()?.catch(() => undefined);
    await this.alone(projectId, accountId, work);
  }

  /** Changes the account of one tab. Only within `whenFree`. */
  switchTab(tabId: string, accountId: string): Promise<SwitchResult> {
    return this.switch(this.store.tab(tabId).projectId, accountId, { tabId });
  }

  /** What a tab needs for a login. Without an account it is that of the usual profile, which becomes one by that. */
  private loginOf(env: EnvId, next: AfterLogin) {
    const { provider, accountId } = next;
    const account = accountId === undefined ? undefined : this.store.account(accountId);
    if (account && account.provider !== provider) throw new Error(t().common.otherAgent);
    if (account && account.env !== env) throw new Error(t().common.otherEnv);
    return { title: t().accounts.login(account?.name ?? aboutAgent(provider).name), accountId, next, login: true };
  }

  private beginLogin(tab: Tab): Tab {
    this.logins.add(tab.id);
    this.terminals.runFirstCommand(tab.id);
    return tab;
  }

  private async changeLogin(tabId: string, byBrowser: boolean): Promise<void> {
    const tab = this.store.tab(tabId);
    if (tab.kind !== "terminal" || !tab.login || !tab.next) throw new Error(t().common.notTerminal);
    const { next } = tab;
    // The end of the command that runs now is not the end of this login.
    this.logins.delete(tabId);
    this.loggedIn.delete(tabId);
    this.store.update(() => {
      tab.next = { ...next, byBrowser };
    });
    this.terminals.runFirstCommand(tabId);
    await this.terminals.restart(tabId);
    this.logins.add(tabId);
    // The new shell may not even have started.
    if (isGone(this.terminals.states()[tabId])) this.wayEnds(tab);
  }

  private async checkLogin(tabId: string): Promise<LoginResult> {
    const { store } = this;
    const tab = store.tab(tabId);
    // The user may cancel it while the agent is being asked.
    if (tab.kind !== "terminal" || !tab.next) throw new Error(t().common.notTerminal);
    const { next } = tab;
    const { provider } = next;
    const over = this.loggedIn.has(tabId) ? { isOver: true } : {};
    const isAlone = tab.projectId === NO_PROJECT;
    const project = isAlone ? { env: shellEnv(tab.shell), accounts: {} } : store.project(tab.projectId);
    if (!next.accountId) await discoverOnce(store, project.env, [provider]);
    const { state } = store;
    const found = accountOf(state, project, provider) ?? accountsOf(state, project, provider)[0];
    const accountId = next.accountId ?? found?.id;
    return { ...(await checkAgent(store, project.env, provider, accountId)), accountId, ...over };
  }

  private async search(): Promise<{ found: number; skipped: EnvId[] }> {
    const here = await discoverAccounts(this.store, host.env);
    const others = (await listDistros()).map((name): EnvId => `wsl:${name}`);
    const skipped: EnvId[] = [];
    const lookInto = async (env: EnvId) => {
      if (await isAwake(env)) return discoverAccounts(this.store, env);
      skipped.push(env);
      return [];
    };
    const failed = (env: EnvId) => (error: Error) => {
      console.error(error.message);
      skipped.push(env);
      return [];
    };
    const there = await Promise.all(others.map((env) => lookInto(env).catch(failed(env))));
    return { found: here.length + there.flat().length, skipped };
  }

  /** One change of accounts at a time for an account and for a project. */
  private alone<T>(projectId: string, accountId: string, change: () => Promise<T>): Promise<T> {
    if (this.switching.has(accountId)) throw new Error(t().accounts.connecting);
    if (this.switching.has(projectId)) throw new Error(t().accounts.switching);
    const changed = change();
    for (const id of [accountId, projectId]) this.switching.set(id, changed);
    return changed.finally(() => {
      for (const id of [accountId, projectId]) this.switching.delete(id);
    });
  }

  /** The account to keep in a tab: none if it is the one of the project, so that the tab follows it. */
  ownAccount(project: Project, accountId: string | undefined): string | undefined {
    if (accountId === undefined) return undefined;
    const { env, provider } = this.store.account(accountId);
    if (env !== project.env) throw new Error(t().common.otherEnv);
    return accountId === accountOf(this.store.state, project, provider)?.id ? undefined : accountId;
  }

  /** Conversations that are being merged at the moment; the app waits for them before it ends. */
  async settled(): Promise<void> {
    const limit = new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    await Promise.race([Promise.allSettled(this.switching.values()), limit]);
  }

  /** Opens the agent in a terminal, with a new conversation or with `past`. */
  openAgent(project: Project, provider: ProviderId, accountId?: string, past?: { sessionId: string; title?: string }) {
    if (accountId && this.store.account(accountId).provider !== provider) throw new Error(t().common.otherAgent);
    const shell = usualShell(project.env);
    const { name, takesNumber } = aboutAgent(provider);
    const sessionId = past?.sessionId ?? (takesNumber ? randomUUID() : undefined);
    const agent = sessionId ? { provider, sessionId } : { provider };
    const own = this.ownAccount(project, accountId);
    const purpose = { agent, ...(own ? { accountId: own } : {}), ...(past?.title ? { titled: true } : {}) };
    const tab = openTerminalTab(this.store, project.id, shell, past?.title ?? name, purpose);
    this.terminals.runFirstCommand(tab.id);
    return tab;
  }

  /** Takes the account off the list. The profile stays on disk, so nothing in it can be lost. */
  private async remove(id: string): Promise<void> {
    const { store } = this;
    if (this.switching.has(id)) throw new Error(t().accounts.switchingTo);
    const { env, provider, dir } = store.account(id);
    const used = store.state.projects.filter((project) => accountOf(store.state, project, provider)?.id === id);
    // Without its choice a project takes the default account, so only that one has to stay.
    if (used.length > 0 && dir === null) {
      throw new Error(t().accounts.usedIn(used.map(({ name }) => name).join(", ")));
    }
    const works = (tab: Tab) => {
      if (tab.kind !== "terminal" && tab.kind !== "chat") return false;
      if (ownAccounts(tab).includes(id) || (tab.kind === "chat" && tab.switchTo?.accountId === id)) return true;
      if (agentOf(tab) === provider && accountFor(store.state, tab, provider)?.id === id) return true;
      // An agent the user has typed goes on under its account also after a switch.
      return this.agentIn(tab.id)?.accountId === id;
    };
    const tabs = store.state.tabs.filter(works);
    if (tabs.length > 0) {
      // The tab may be in a project that is not open or even inactive.
      const names = tabs.map(({ title, projectId }) =>
        projectId === NO_PROJECT ? title : `${title} (${store.project(projectId).name})`,
      );
      throw new Error(t().accounts.closeTabsFirst(names.join(", ")));
    }
    endSearch(store, env, provider);
    store.update((state) => {
      state.accounts = state.accounts.filter((account) => account.id !== id);
      for (const project of used) delete project.accounts[provider];
      delete state.limits[id];
    });
    // An agent typed in their open shells must not start under it any more.
    const followed = used.flatMap((project) => this.affected(project, provider, undefined));
    for (const result of await this.prepare(followed, env)) if (result.status === "rejected") throw result.reason;
  }

  /** Tells the open shells the accounts of their tabs. Those of another system do not use accounts of this one. */
  private prepare(tabs: (TerminalTab | ChatTab)[], env: EnvId) {
    const shells = tabs.filter((tab) => tab.kind === "terminal" && shellEnv(tab.shell) === env);
    return Promise.allSettled(shells.map((tab) => this.folders.prepare(tab as TerminalTab)));
  }

  /** Splits the own accounts of a tab into the one for an agent and the one for the other agent. */
  private ownFor(tab: TerminalTab | ChatTab, provider: ProviderId): { own?: string; other?: string } {
    const isFor = (id: string) =>
      this.store.state.accounts.some((known) => known.id === id && known.provider === provider);
    const ids = ownAccounts(tab);
    return { own: ids.find(isFor), other: ids.find((id) => !isFor(id)) };
  }

  /** Without an own account the tab follows its project. What it has for the other agent stays. */
  private setOwn(tab: TerminalTab | ChatTab, provider: ProviderId, own: string | undefined): void {
    const { other } = this.ownFor(tab, provider);
    tab.accountId = own ?? other;
    tab.otherAccountId = own ? other : undefined;
  }

  /** Tabs a change of the account is for: one of them, or all that follow the project. */
  private affected(project: Project, provider: ProviderId, tabId: string | undefined): (TerminalTab | ChatTab)[] {
    return this.store.state.tabs.flatMap((tab) => {
      if (tab.projectId !== project.id || (tab.kind !== "terminal" && tab.kind !== "chat")) return [];
      return (tabId ? tab.id === tabId : !this.ownFor(tab, provider).own) ? [tab] : [];
    });
  }

  /** Those of the tabs that were opened for the agent and where it runs now, and not the other one. */
  private running(tabs: (TerminalTab | ChatTab)[], provider: ProviderId) {
    const states = { ...this.terminals.states(), ...this.chats.states() };
    return tabs.flatMap((tab) => {
      const opened = tab.kind === "chat" ? tab.provider : tab.agent?.provider;
      const state = states[tab.id];
      // The state of the tab knows an agent started by hand only when its conversation has been saved.
      const isHere = opened === provider && (this.agentIn(tab.id)?.provider ?? agentOf(tab)) === provider;
      const runs =
        isHere && !this.terminals.onlyOffers(tab.id) && ["idle", "background", "working", "attention"].includes(state);
      return runs ? [{ tab, idle: state === "idle" }] : [];
    });
  }

  /** The same conversation goes on in a new process. */
  private async restartAgent(tab: TerminalTab | ChatTab): Promise<void> {
    if (tab.kind === "chat") return this.chats.restart(tab.id);
    this.terminals.runFirstCommand(tab.id);
    await this.terminals.restart(tab.id);
  }

  /** Tabs without an agent, servers among them, keep running. */
  private async switch(
    projectId: string,
    accountId: string,
    { stop, merge, tabId }: { stop?: boolean; merge?: boolean; tabId?: string },
  ): Promise<SwitchResult> {
    const { store } = this;
    const project = store.project(projectId);
    const account = store.account(accountId);
    const { provider } = account;
    if (tabId && !mayUse(store.tab(tabId), provider)) throw new Error(t().common.otherAgent);
    const agents = () => this.running(this.affected(project, provider, tabId), provider);
    const answering = () => !stop && agents().some(({ idle }) => !idle);
    if (answering()) return { status: "busy" };
    const shared = await this.share(project, account, merge);
    if (shared.status !== "ok") return shared;
    // This may have taken seconds, and the user has gone on with the agent. Common conversations do no harm to it.
    if (answering()) return { status: "busy" };
    const tabs = this.affected(project, provider, tabId);
    const own = this.ownAccount(project, accountId);
    store.update(() => {
      if (!tabId) project.accounts[provider] = accountId;
      for (const tab of tabId ? tabs : []) {
        this.setOwn(tab, provider, own);
        // What the chat has waited for is an older choice.
        if (tab.kind === "chat") delete tab.switchTo;
      }
    });
    // A tab that fails must not leave the others half switched.
    const prepared = await this.prepare(tabs, project.env);
    await Promise.all(agents().map(({ tab }) => this.restartAgent(tab)));
    for (const result of prepared) if (result.status === "rejected") throw result.reason;
    return { status: "ok" };
  }

  /** All accounts of a project work with the same conversations. */
  private async share(project: Project, account: Account, merge = false): Promise<SwitchResult> {
    if (account.env !== project.env) throw new Error(t().common.otherEnv);
    if (account.dir === null) return { status: "ok" };
    const offer = `${account.id} ${project.id}`;
    const { env, dir: profile, provider } = account;
    const accounts = partsOf(provider);
    const backupDir = merge ? this.backups.get(offer) : undefined;
    const main = await accounts.main(env);
    const shared = await accounts.share({ env, main, profile, backupDir, projectPath: project.path });
    if (shared.status === "merge") this.backups.set(offer, shared.backupDir);
    else this.backups.delete(offer);
    return shared;
  }
}
