import { randomUUID } from "node:crypto";
import { agentOf } from "@shared/accounts";
import { tabsInOrder } from "@shared/order";
import { barTabId, isInBar } from "@shared/panes";
import { t } from "@shared/texts";
import type { AppState, Project, Tab, TerminalTab } from "@shared/types";
import type { Store } from "../store";

/** "PowerShell", then "PowerShell 2" and so on. */
export function freeTitle(tabs: Tab[], name: string): string {
  const taken = new Set(tabs.map((tab) => tab.title));
  let title = name;
  for (let number = 2; taken.has(title); number++) title = `${name} ${number}`;
  return title;
}

/** Shows the tab. The project remembers the agent the user has worked with last. */
function activate(state: AppState, tab: Tab): void {
  state.activeTabs[tab.projectId] = tab.id;
  const provider = agentOf(tab);
  const project = state.projects.find(({ id }) => id === tab.projectId);
  if (project && provider) project.provider = provider;
}

/** The project to show instead of this one: the next active one, or else the one before it. */
export function neighbourOf(projects: Project[], id: string): string | null {
  const index = projects.findIndex((project) => project.id === id);
  const isActive = ({ inactive }: Project) => !inactive;
  return (projects.slice(index + 1).find(isActive) ?? projects.slice(0, index).findLast(isActive))?.id ?? null;
}

/** Puts the tab after the others of its project and shows it. */
export function addTab(store: Store, tab: Tab): Tab {
  if (store.project(tab.projectId).inactive) throw new Error(t().common.projectInactive);
  store.update((state) => {
    state.tabs.push(tab);
    state.activeProjectId = tab.projectId;
    activate(state, tab);
  });
  return tab;
}

/** Shows the tab of the project that is open for the same, or adds this one. */
export function openOnce(store: Store, tab: Tab, same: (tab: Tab) => boolean): Tab {
  const open = store.state.tabs.find((other) => other.projectId === tab.projectId && same(other));
  if (!open) return addTab(store, tab);
  setActiveTab(store, open.projectId, open.id);
  return open;
}

/** The new tab takes the place of the old one, also as the active one. */
export function replaceTab(store: Store, tabId: string, tab: Tab): Tab {
  store.tab(tabId);
  store.update((state) => {
    state.tabs = state.tabs.map((old) => (old.id === tabId ? tab : old));
    if (state.activeTabs[tab.projectId] === tabId) state.activeTabs[tab.projectId] = tab.id;
  });
  return tab;
}

export function openTerminalTab(
  store: Store,
  projectId: string,
  shell: string,
  name: string,
  purpose: Pick<TerminalTab, "agent" | "accountId" | "login" | "next" | "commandId" | "titled"> = {},
): Tab {
  store.project(projectId);
  const siblings = store.state.tabs.filter((tab) => tab.projectId === projectId);
  return addTab(store, {
    id: randomUUID(),
    projectId,
    kind: "terminal",
    title: freeTitle(siblings, name),
    shell,
    ...purpose,
  });
}

/** Removes the tab; if it was the active one, its neighbour takes its place. */
export function removeTab(store: Store, tabId: string): void {
  const { projectId } = store.tab(tabId);
  store.update((state) => {
    const siblings = state.tabs.filter((tab) => tab.projectId === projectId && isInBar(tab));
    const index = siblings.findIndex((tab) => tab.id === tabId);
    state.tabs = state.tabs.filter((tab) => tab.id !== tabId);
    if (state.activeTabs[projectId] !== tabId) return;
    const next = siblings[index + 1] ?? siblings[index - 1];
    if (next) activate(state, next);
    else delete state.activeTabs[projectId];
  });
}

export function setActiveTab(store: Store, projectId: string, tabId: string): void {
  const tab = store.tab(tabId);
  if (tab.projectId !== projectId) throw new Error(t().shell.tabOfOther);
  store.update((state) => {
    state.activeProjectId = projectId;
    activate(state, tab);
    const bar = state.tabs.find(({ id }) => id === barTabId(tab));
    if (!bar || bar === tab) return;
    state.activeTabs[projectId] = bar.id;
    if (bar.kind === "terminal") bar.activePane = tab.id;
  });
}

export function reorderTabs(store: Store, projectId: string, ids: string[]): void {
  store.update((state) => {
    state.tabs = tabsInOrder(state.tabs, projectId, ids);
  });
}

/** Returns the tabs that were removed together with the project. */
export function removeProject(store: Store, projectId: string): Tab[] {
  store.project(projectId);
  const removed = store.state.tabs.filter((tab) => tab.projectId === projectId);
  store.update((state) => {
    if (state.activeProjectId === projectId) state.activeProjectId = neighbourOf(state.projects, projectId);
    state.projects = state.projects.filter(({ id }) => id !== projectId);
    state.tabs = state.tabs.filter((tab) => tab.projectId !== projectId);
    delete state.activeTabs[projectId];
  });
  return removed;
}
