import { randomUUID } from "node:crypto";
import { shellEnv } from "@shared/accounts";
import {
  activePane,
  barTabId,
  isInBar,
  layoutOf,
  type PanePath,
  paneIds,
  panesOf,
  withoutPane,
  withPane,
  withShare,
} from "@shared/panes";
import { t } from "@shared/texts";
import type { AppState, PaneSplit, Tab, TerminalTab } from "@shared/types";
import type { Store } from "../store";
import { freeTitle, removeTab } from "./tabs";

function terminalOf({ tabs }: AppState, tabId: string): TerminalTab {
  const tab = tabs.find(({ id }) => id === tabId);
  if (tab?.kind !== "terminal") throw new Error(t().shell.onlyTerminals);
  return tab;
}

const rootOf = (state: AppState, tabId: string) => terminalOf(state, barTabId(terminalOf(state, tabId)));

/** Opens a shell like that of the pane next to it, in the same folder. */
export function splitPane(store: Store, tabId: string, side: PaneSplit["side"], name: string): Tab {
  const from = terminalOf(store.state, tabId);
  const root = rootOf(store.state, tabId);
  const project = store.project(from.projectId);
  const cwd = from.cwd ?? (shellEnv(from.shell) === project.env ? project.path : undefined);
  const siblings = store.state.tabs.filter((tab) => tab.projectId === from.projectId);
  const pane: TerminalTab = {
    id: randomUUID(),
    projectId: from.projectId,
    kind: "terminal",
    title: freeTitle(siblings, name),
    shell: from.shell,
    paneOf: root.id,
    ...(cwd ? { cwd } : {}),
    ...(from.accountId ? { accountId: from.accountId } : {}),
    ...(from.otherAccountId ? { otherAccountId: from.otherAccountId } : {}),
  };
  store.update((state) => {
    root.panes = withPane(layoutOf(root), from.id, side, pane.id);
    root.activePane = pane.id;
    state.tabs.push(pane);
  });
  return pane;
}

export function setActivePane(store: Store, tabId: string): void {
  const root = rootOf(store.state, tabId);
  if ((root.activePane ?? root.id) === tabId) return;
  store.update(() => {
    root.activePane = tabId;
  });
}

export function resizePanes(store: Store, tabId: string, path: PanePath, share: number): void {
  const root = rootOf(store.state, tabId);
  store.update(() => {
    root.panes = withShare(layoutOf(root), path, share);
  });
}

function neighbour(ids: string[], id: string): string | undefined {
  const place = ids.indexOf(id);
  return ids[place - 1] ?? ids[place + 1];
}

/**
 * Makes one pane a tab of its own, right after the one it was in; without other panes nothing changes. If it was the tab
 * in the bar itself, one of the others takes its place there.
 */
export function takePane(store: Store, tabId: string): void {
  const { state } = store;
  const pane = terminalOf(state, tabId);
  const root = rootOf(state, tabId);
  const left = withoutPane(layoutOf(root), tabId);
  if (!left) return;
  const ids = paneIds(left);
  const shown = activePane(state.tabs, root).id;
  const active = shown === tabId ? neighbour(paneIds(layoutOf(root)), tabId) : shown;
  const heir = root === pane ? terminalOf(state, ids[0]) : root;
  store.update(() => {
    for (const one of panesOf(state.tabs, root) as TerminalTab[]) {
      delete one.paneOf;
      delete one.panes;
      delete one.activePane;
    }
    if (typeof left !== "string") Object.assign(heir, { panes: left, activePane: active });
    for (const id of ids) if (id !== heir.id) terminalOf(state, id).paneOf = heir.id;
    // A name the user has given belongs to the whole tab.
    if (heir !== root && root.renamed) Object.assign(heir, { title: root.title, renamed: true });
    state.tabs = state.tabs.flatMap((tab) => {
      if (tab === root) return [heir, pane];
      return tab === heir || tab === pane ? [] : [tab];
    });
    if (state.activeTabs[root.projectId] === root.id) state.activeTabs[root.projectId] = heir.id;
  });
}

/** Closes one pane, and the tab itself with its last one. */
export function removePane(store: Store, tabId: string): void {
  takePane(store, tabId);
  removeTab(store, tabId);
}

/** Removes a tab of the bar with all its panes and returns them. */
export function removeWholeTab(store: Store, tabId: string): Tab[] {
  const tab = store.tab(tabId);
  if (!isInBar(tab)) throw new Error(t().shell.paneNotTab);
  const panes = panesOf(store.state.tabs, tab);
  removeTab(store, tabId);
  store.update((state) => {
    state.tabs = state.tabs.filter((other) => !panes.includes(other));
  });
  return panes;
}
