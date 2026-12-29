import { agentOf } from "@shared/accounts";
import type { AppState, Project, Tab, TabState } from "@shared/types";

/** What the agents of a project do, the most urgent first. `finished`: the user has not looked at the answer yet. */
const SIGNS = ["attention", "working", "finished", "background"] as const;

export interface Sign {
  state: (typeof SIGNS)[number] | "paused";
  /** So many agents are in this state. */
  count: number;
}

interface States {
  app: AppState | null;
  tabStates: Record<string, TabState>;
}

/** What the agents of a project do: the tabs by their signs, the most urgent first. */
function signsOf({ app, tabStates }: States, finished: string[], projectIds: string[]) {
  const agents = app?.tabs.filter((tab) => projectIds.includes(tab.projectId) && agentOf(tab)) ?? [];
  const signOf = ({ id }: Tab) => (finished.includes(id) ? "finished" : tabStates[id]);
  const signs = SIGNS.map((state) => ({ state, tabs: agents.filter((tab) => signOf(tab) === state) }));
  return { agents, signs: signs.filter(({ tabs }) => tabs.length > 0) };
}

/** Nothing for a project without an agent: a shell that runs a server for the whole day is no work of an agent. */
export function projectSign(states: States, finished: string[], projectId: string): Sign | undefined {
  const { agents, signs } = signsOf(states, finished, [projectId]);
  if (agents.length === 0) return undefined;
  return signs[0] ? { state: signs[0].state, count: signs[0].tabs.length } : { state: "paused", count: 0 };
}

export interface GroupSign {
  state: Sign["state"];
  /** The tabs of the agents in this state. */
  tabs: Tab[];
  /** The names of their projects. */
  names: string[];
}

/** Everything the agents of several projects do at the moment. If none is at work, only that. */
export function groupSigns(states: States, finished: string[], projects: Project[]): GroupSign[] {
  const { agents, signs } = signsOf(
    states,
    finished,
    projects.map(({ id }) => id),
  );
  const namesOf = (tabs: Tab[]) =>
    projects.filter(({ id }) => tabs.some(({ projectId }) => projectId === id)).map(({ name }) => name);
  const shown = signs.length > 0 ? signs : [{ state: "paused" as const, tabs: agents }];
  return shown.filter(({ tabs }) => tabs.length > 0).map(({ state, tabs }) => ({ state, tabs, names: namesOf(tabs) }));
}
