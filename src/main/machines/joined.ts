import { NO_PROJECT, shellEnv } from "@shared/accounts";
import type { HandOverTo, PastConversation } from "@shared/api";
import { serverOf } from "@shared/env";
import { paneIds } from "@shared/panes";
import type { AppState, Tab, TerminalTab } from "@shared/types";
import { accountHere, envHere, terminalHere } from "./names";
import type { Told } from "./told";

/** The login of an agent that was opened in the settings. */
const isAlone = (tab: Tab) => tab.projectId === NO_PROJECT && tab.kind === "terminal" && tab.login === true;

/** Without panes if one of them is a tab of somebody else. */
function withOwnPanes(tab: TerminalTab, places: ReadonlyMap<string, string>): TerminalTab {
  const { panes, activePane, ...rest } = tab;
  return !panes || paneIds(panes).every((id) => places.get(id) === tab.projectId) ? tab : rest;
}

/** The tabs of one server that belong to a project of it or to none, with the names of this computer. */
function tabsOf(machineId: string, told: Told, projects: ReadonlySet<string>, taken: ReadonlySet<string>): Tab[] {
  const news = told.tabs.filter((tab) => (projects.has(tab.projectId) || isAlone(tab)) && !taken.has(tab.id));
  const placeOf = new Map(news.map(({ id, projectId }) => [id, projectId]));
  return news
    .filter((tab) => {
      // A pane belongs to a tab beside it.
      const paneOf = tab.kind === "terminal" ? tab.paneOf : undefined;
      return paneOf === undefined || placeOf.get(paneOf) === tab.projectId;
    })
    .map((tab) => (tab.kind === "terminal" ? terminalHere(machineId, withOwnPanes(tab, placeOf)) : tab));
}

/** What the servers bring into the state of this computer. */
type Shared = Pick<
  AppState,
  "tabs" | "activeTabs" | "newPlaces" | "accounts" | "limits" | "agentChoices" | "pastUses" | "chains"
>;

function addAccounts(state: Shared, machineId: string, told: Told, taken: Set<string>): void {
  for (const account of told.accounts) {
    if (taken.has(account.id)) continue;
    taken.add(account.id);
    state.accounts.push(accountHere(machineId, account));
    // The name may also be one that every object has.
    const limits = Object.hasOwn(told.limits, account.id) ? told.limits[account.id] : undefined;
    if (limits?.accountId === account.id) state.limits[account.id] = limits;
  }
  // Of an agent that has never run here.
  state.agentChoices = { ...told.agentChoices, ...state.agentChoices };
  // A server speaks only of its own conversations, also if this computer has one with the same id.
  const ofServer = <T>(one: T) => ({ ...one, server: machineId });
  state.pastUses = [...state.pastUses, ...told.pastUses.map(ofServer)];
  state.chains = [...state.chains, ...told.chains.map(ofServer)];
}

function addTabs(state: Shared, machineId: string, told: Told, taken: Set<string>, projects: ReadonlySet<string>) {
  const news = tabsOf(machineId, told, projects, taken);
  for (const tab of news) {
    state.tabs.push(tab);
    taken.add(tab.id);
  }
  for (const id of projects) {
    const active = told.activeTabs[id];
    if (news.some((tab) => tab.id === active && tab.projectId === id)) state.activeTabs[id] = active;
  }
  if (told.newPlace !== undefined) state.newPlaces[envHere(machineId)] = told.newPlace;
}

/**
 * The state for the page: that of the own core, which has every project in its list, with the tabs and accounts of the
 * servers that are known, and the names of the others that have projects. `parted`: known only as they were. What a server says of a project, a tab or an account that
 * is not its own is left out.
 */
export function joined(own: AppState, machines: ReadonlyMap<string, Told>, parted: ReadonlySet<string>): AppState {
  const away = new Set(own.projects.flatMap(({ env }) => serverOf(env) ?? []).filter((id) => !machines.has(id)));
  if (machines.size === 0 && away.size === 0) return own;
  const state: Shared = {
    tabs: [...own.tabs],
    activeTabs: { ...own.activeTabs },
    newPlaces: { ...own.newPlaces },
    accounts: [...own.accounts],
    limits: { ...own.limits },
    agentChoices: own.agentChoices,
    pastUses: own.pastUses,
    chains: own.chains,
  };
  const taken = new Set([...own.tabs, ...own.accounts].map(({ id }) => id));
  for (const [machineId, told] of machines) {
    const projects = new Set(own.projects.filter(({ env }) => serverOf(env) === machineId).map(({ id }) => id));
    addTabs(state, machineId, told, taken, projects);
    addAccounts(state, machineId, told, taken);
  }
  return { ...own, ...state, away: [...away], parted: [...parted] };
}

/** The server of a project, if it is on one. */
export function machineOfProject({ projects }: Pick<AppState, "projects">, projectId: unknown): string | undefined {
  const project = projects.find(({ id }) => id === projectId);
  return (project && serverOf(project.env)) ?? undefined;
}

/** The file with what was said is written beside the project, and an agent on another computer could not read it. */
export function isBetweenComputers(state: Pick<AppState, "projects">, [past, to]: unknown[]): boolean {
  const from = serverOf((past as PastConversation).env) ?? undefined;
  return from !== machineOfProject(state, (to as HandOverTo).projectId);
}

export function machineOfTab(state: Pick<AppState, "projects" | "tabs">, tabId: unknown): string | undefined {
  const tab = state.tabs.find(({ id }) => id === tabId);
  if (tab?.kind === "terminal" && isAlone(tab)) return serverOf(shellEnv(tab.shell)) ?? undefined;
  return tab && machineOfProject(state, tab.projectId);
}

export function machineOfAccount({ accounts }: Pick<AppState, "accounts">, accountId: unknown): string | undefined {
  const account = accounts.find(({ id }) => id === accountId);
  return (account && serverOf(account.env)) ?? undefined;
}
