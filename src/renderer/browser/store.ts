import type { BrowserAgentsState, BrowserState } from "@shared/api";
import { restingTabs } from "@shared/inactive";
import { create } from "zustand";
import { bridge, showError } from "../state";

interface BrowserPages extends BrowserAgentsState {
  states: Record<string, BrowserState>;
}

export const useBrowser = create<BrowserPages>(() => ({ states: {}, driven: [], requests: [] }));

function setState(state: BrowserState): void {
  useBrowser.setState(({ states }) => ({ states: { ...states, [state.tabId]: state } }));
}

export async function loadPage(tabId: string): Promise<void> {
  const state = await bridge.invoke("browserState", tabId);
  if (state) setState(state);
}

export function connectBrowser(): void {
  let told = false;
  bridge.on("browserState", setState);
  // The page is gone, and so is what it has told: an old error would keep a tab that comes back from loading.
  bridge.on("state", (app) => {
    const resting = restingTabs(app);
    const known = Object.entries(useBrowser.getState().states);
    const left = known.filter(([tabId]) => !resting.has(tabId) && app.tabs.some(({ id }) => id === tabId));
    if (left.length < known.length) useBrowser.setState({ states: Object.fromEntries(left) });
  });
  bridge.on("browserAgents", (state) => {
    told = true;
    useBrowser.setState(state);
  });
  bridge.invoke("browserAgents").then((state) => {
    // What came meanwhile is newer.
    if (!told) useBrowser.setState(state);
  }, showError);
}
