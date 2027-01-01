import { barTabId } from "@shared/panes";
import type { AppState, Tab } from "@shared/types";
import { sendShown } from "./state";

/** What the user has chosen is shown at once: the core may be busy, and a click without an answer looks like a failure. */
export function showProject(projectId: string): void {
  sendShown(() => ({ activeProjectId: projectId }), "setActiveProject", projectId);
}

/** In a tab that is split this is the pane the user goes to. */
function withTab({ tabs, activeTabs }: AppState, tab: Tab): Partial<AppState> {
  const { id, projectId } = tab;
  const bar = barTabId(tab);
  const isPane = bar !== id;
  return {
    activeProjectId: projectId,
    activeTabs: { ...activeTabs, [projectId]: bar },
    ...(isPane && {
      tabs: tabs.map((one) => (one.id === bar && one.kind === "terminal" ? { ...one, activePane: id } : one)),
    }),
  };
}

export function showTab(tab: Tab): void {
  // It may have been closed until the core answers.
  const change = (app: AppState) => (app.tabs.some(({ id }) => id === tab.id) ? withTab(app, tab) : {});
  sendShown(change, "setActiveTab", tab.projectId, tab.id);
}
