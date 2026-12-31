import { serverOf } from "@shared/env";
import type { AppState, Tab } from "@shared/types";
import { envHere, terminalHere } from "./names";
import type { Told } from "./told";

/** The tabs of one server that belong to a project of it, with the names of this computer. */
function tabsOf(machineId: string, told: Told, projects: ReadonlySet<string>, taken: ReadonlySet<string>): Tab[] {
  const news = told.tabs.filter(({ id, projectId }) => projects.has(projectId) && !taken.has(id));
  const placeOf = new Map(news.map(({ id, projectId }) => [id, projectId]));
  return news
    .filter((tab) => {
      // A pane belongs to a tab beside it.
      const paneOf = tab.kind === "terminal" ? tab.paneOf : undefined;
      return paneOf === undefined || placeOf.get(paneOf) === tab.projectId;
    })
    .map((tab) => (tab.kind === "terminal" ? terminalHere(machineId, tab) : tab));
}

/**
 * The state for the page: that of the own core, which has every project in its list, with the tabs of the servers that
 * are connected, and the names of the others that have projects. What a server says of a project or a tab that is not its
 * own is left out.
 */
export function joined(own: AppState, machines: ReadonlyMap<string, Told>): AppState {
  const away = new Set(own.projects.flatMap(({ env }) => serverOf(env) ?? []).filter((id) => !machines.has(id)));
  if (machines.size === 0 && away.size === 0) return own;
  const tabs = [...own.tabs];
  const activeTabs = { ...own.activeTabs };
  const newPlaces = { ...own.newPlaces };
  const taken = new Set(tabs.map(({ id }) => id));
  for (const [machineId, told] of machines) {
    const projects = new Set(own.projects.filter(({ env }) => serverOf(env) === machineId).map(({ id }) => id));
    const news = tabsOf(machineId, told, projects, taken);
    for (const tab of news) {
      tabs.push(tab);
      taken.add(tab.id);
    }
    for (const id of projects) {
      const active = told.activeTabs[id];
      if (news.some((tab) => tab.id === active && tab.projectId === id)) activeTabs[id] = active;
    }
    if (told.newPlace !== undefined) newPlaces[envHere(machineId)] = told.newPlace;
  }
  return { ...own, tabs, activeTabs, newPlaces, away: [...away] };
}

/** The server of a project, if it is on one. */
export function machineOfProject({ projects }: Pick<AppState, "projects">, projectId: unknown): string | undefined {
  const project = projects.find(({ id }) => id === projectId);
  return (project && serverOf(project.env)) ?? undefined;
}

export function machineOfTab(state: Pick<AppState, "projects" | "tabs">, tabId: unknown): string | undefined {
  const tab = state.tabs.find(({ id }) => id === tabId);
  return tab && machineOfProject(state, tab.projectId);
}
