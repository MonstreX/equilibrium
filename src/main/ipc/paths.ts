import type { Store } from "../store";
import { pathForShell } from "../terminal/shells";

/** Windows paths as the shell or the agent of the tab sees them. */
export function pathsForTab(store: Store, tabId: string, paths: string[]): string[] {
  const tab = store.tab(tabId);
  // Shells of WSL are named like their environment, and an agent in Windows takes paths as they are.
  const shell = tab.kind === "terminal" ? tab.shell : store.project(tab.projectId).env;
  return paths.map((path) => pathForShell(shell, path));
}
