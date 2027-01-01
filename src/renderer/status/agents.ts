import { agentOf } from "@shared/accounts";
import { activePane } from "@shared/panes";
import type { AppState, Tab, TabState } from "@shared/types";
import { showTab } from "../active";
import { send, useView } from "../state";

/** The tabs of all projects whose agent is in this state, in the order of the window. */
export function agentsIn(
  { app, tabStates }: { app: AppState | null; tabStates: Record<string, TabState> },
  state: TabState,
): Tab[] {
  if (!app) return [];
  return app.projects.flatMap(({ id }) =>
    app.tabs.filter((tab) => tab.projectId === id && tabStates[tab.id] === state && agentOf(tab) !== undefined),
  );
}

/** The one after the tab or the pane the user is in, so that repeated clicks go through all of them. */
export function nextOf(tabs: Tab[], shown: string | undefined): Tab | undefined {
  return tabs[(tabs.findIndex(({ id }) => id === shown) + 1) % tabs.length];
}

export function goToNext(state: TabState): void {
  goToOneOf(agentsIn(useView.getState(), state));
}

/** Shows one of these tabs; repeated clicks go through all of them. */
export function goToOneOf(tabs: Tab[]): void {
  const { app } = useView.getState();
  const open = app?.tabs.find(({ id }) => id === app.activeTabs[app.activeProjectId ?? ""]);
  const next = nextOf(tabs, app && open ? activePane(app.tabs, open).id : undefined);
  if (!next) return;
  showTab(next);
  // The first pane has the number of the whole tab, and that alone would leave the user in another pane.
  if (next.kind === "terminal" && next.panes) send("setActivePane", next.id);
}
