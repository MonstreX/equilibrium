import { FIRST_AGENT, usualAgent } from "./agents";
import { isHost, isServer, LINUX_SHELLS, serverOf, usualShell } from "./env";
import type { Account, AppState, ChatTab, EnvId, Project, ProviderId, ShellInfo, Tab, TerminalTab } from "./types";

type Known = Pick<AppState, "accounts" | "projects">;

/** Stands in a tab with a login that was opened in the settings. It is in no list of tabs and ends with the app. */
export const NO_PROJECT = "";

/**
 * The shells of WSL are named like their environment, and so is the usual one of Linux. On a server the others stand after
 * its environment: `ssh:<id>/zsh`. Any other name is of Windows.
 */
export function shellEnv(shell: string): EnvId {
  if (shell.startsWith("ssh:")) return shell.replace(/\/.*/, "") as EnvId;
  if (shell.startsWith("wsl:")) return shell as EnvId;
  return shell === usualShell("linux") || LINUX_SHELLS.includes(shell) ? "linux" : "win";
}

/**
 * The shells to choose from in a project: those of the computer it is on. cmd does not work in a folder of WSL: for
 * Windows it lies in the network.
 */
export function offeredShells(shells: ShellInfo[], { env }: Pick<Project, "env">): ShellInfo[] {
  if (isServer(env)) return shells.filter((shell) => shell.env === env);
  const own = shells.filter((shell) => !isServer(shell.env));
  return isHost(env) ? own : own.filter(({ id }) => id !== "cmd");
}

/** The agent that works in a tab, also one the user has typed into a shell. */
export function agentOf(tab: Tab): ProviderId | undefined {
  if (tab.kind === "chat") return tab.provider;
  if (tab.kind !== "terminal") return undefined;
  if (tab.running) return tab.running.provider ?? FIRST_AGENT;
  return tab.agentEnded ? undefined : tab.agent?.provider;
}

/** Whether a conversation is open in this tab, also with an agent the user has started by hand. */
export function isOpenIn(tab: Tab, sessionId: string): boolean {
  if (tab.kind === "chat")
    return tab.sessionId === sessionId || tab.before?.some((part) => part.sessionId === sessionId) === true;
  return tab.kind === "terminal" && [tab.agent?.sessionId, tab.running?.sessionId].includes(sessionId);
}

/** The server a tab is on, or nothing if it is on this computer. */
export function serverWith({ projects }: Pick<AppState, "projects">, { projectId }: Tab): string | null {
  return serverOf(projects.find(({ id }) => id === projectId)?.env ?? "win");
}

/** The tab a conversation is open in. The same id on another computer is another conversation. */
export function tabWith(
  app: Pick<AppState, "tabs" | "projects">,
  { env, sessionId }: { env: EnvId; sessionId: string },
): Tab | undefined {
  return app.tabs.find((tab) => isOpenIn(tab, sessionId) && serverWith(app, tab) === serverOf(env));
}

/** Whether the agent of a tab can be started again under another account: not one the user has started by hand. */
export function canSwitch(tab: Tab, projectId: string, provider: ProviderId): boolean {
  if (tab.projectId !== projectId || agentOf(tab) !== provider) return false;
  // `running` is an agent the user has started, maybe with another conversation than the one the tab was opened for.
  return tab.kind === "chat" || (tab.kind === "terminal" && !tab.running);
}

/** Accounts a project can use: a login in Windows does not work inside WSL and the other way round. */
export function accountsOf({ accounts }: Known, { env }: Pick<Project, "env">, provider: ProviderId): Account[] {
  return accounts.filter((account) => account.env === env && account.provider === provider);
}

/** The account of a project for an agent: the chosen one or the default profile of its environment. */
export function accountOf(
  state: Known,
  project: Pick<Project, "env" | "accounts">,
  provider: ProviderId,
): Account | undefined {
  const own = accountsOf(state, project, provider);
  return own.find((account) => account.id === project.accounts[provider]) ?? own.find(({ dir }) => dir === null);
}

/** Accounts a tab has as its own ones, at most one for an agent; the last chosen one is the first. */
export function ownAccounts({ accountId, otherAccountId }: TerminalTab | ChatTab): string[] {
  return [accountId, otherAccountId].filter((id) => id !== undefined);
}

/** The account an agent works under in a tab: the tab's own one or that of its project. */
export function accountFor(state: Known, tab: TerminalTab | ChatTab, provider: ProviderId): Account | undefined {
  const project = state.projects.find(({ id }) => id === tab.projectId);
  const env = tab.kind === "terminal" ? shellEnv(tab.shell) : project?.env;
  const own = state.accounts.find(
    (account) => ownAccounts(tab).includes(account.id) && account.env === env && account.provider === provider,
  );
  if (own) return own;
  return project && project.env === env ? accountOf(state, project, provider) : undefined;
}

/** The account a tab works under. A plain shell is for any agent, so its own choice or the usual agent counts. */
export function accountOfTab(
  state: Known & Pick<AppState, "settings">,
  tab: TerminalTab | ChatTab,
): Account | undefined {
  const chosen = state.accounts.find(({ id }) => id === tab.accountId)?.provider;
  const { provider: last = FIRST_AGENT } = state.projects.find(({ id }) => id === tab.projectId) ?? {};
  const opened = tab.kind === "terminal" ? tab.agent?.provider : undefined;
  return accountFor(state, tab, agentOf(tab) ?? opened ?? chosen ?? usualAgent({ provider: last }, state.settings));
}
