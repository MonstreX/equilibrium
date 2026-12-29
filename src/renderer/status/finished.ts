import { restingTabs } from "@shared/inactive";
import { barTabId } from "@shared/panes";
import type { AppState, TabState } from "@shared/types";
import { create } from "zustand";
import { bridge, useView } from "../state";
import { isBusy } from "./turns";

/** The tab, and all its panes, that the user has in front of them. Nobody looks at a window without the focus. */
export function inFront(app: AppState | null, tabId: string): boolean {
  if (!document.hasFocus()) return false;
  const tab = app?.tabs.find(({ id }) => id === tabId);
  return tab !== undefined && tab.projectId === app?.activeProjectId && app.activeTabs[tab.projectId] === barTabId(tab);
}

/** The tabs with an answer that has ended while the user looked at something else. */
export const useFinished = create<{ tabs: string[] }>(() => ({ tabs: [] }));

/** What a tab did before it began to ask, and whether it had an answer then that nobody has read. */
interface Asking {
  worked: boolean;
  unread: boolean;
}

/**
 * Whether a turn of the agent has ended with this change. One that has only started has answered nothing. After a
 * question about a site the core does not say who acted, and it tells of a turn that began and ended during the question
 * only afterwards.
 */
function hasAnswered(
  { before, state, acted }: { before: TabState | undefined; state: TabState; acted: boolean },
  question: Asking | undefined,
): boolean {
  if (state !== "idle" && state !== "background") return false;
  if (acted) return isBusy(before) || question !== undefined;
  return before === "attention" && question?.worked === true;
}

/** Has to be connected before the state of the window, which then still has the state before the change. */
export function connectFinished(): void {
  /** Kept until the first news after the end of the question. */
  const asking = new Map<string, Asking>();
  /** What is known of the question that begins, goes on or ends with this change, or has just ended. */
  const follow = (tabId: string, before: TabState | undefined, state: TabState, unread: boolean) => {
    if (before !== "attention" && state === "attention") asking.set(tabId, { worked: before === "working", unread });
    const question = asking.get(tabId);
    if (before !== "attention" && state !== "attention") asking.delete(tabId);
    if (question || before !== "attention") return question;
    // The window was opened during the question.
    const unknown = { worked: false, unread: false };
    asking.set(tabId, unknown);
    return unknown;
  };
  bridge.on("tabState", ({ tabId, state, acted }) => {
    const { app, tabStates } = useView.getState();
    const { tabs } = useFinished.getState();
    const before = tabStates[tabId];
    const asks = before === "attention";
    const question = follow(tabId, before, state, tabs.includes(tabId));
    const others = tabs.filter((id) => id !== tabId);
    const wasUnread = tabs.includes(tabId) || (asks && question?.unread === true);
    // A tab whose background work or question ends still has the answer nobody has read.
    const isUnread =
      !isBusy(state) && (wasUnread || (hasAnswered({ before, state, acted }, question) && !inFront(app, tabId)));
    useFinished.setState({ tabs: isUnread ? [...others, tabId] : others });
  });
  const look = () => {
    const { app } = useView.getState();
    const { tabs } = useFinished.getState();
    for (const [tabId, question] of asking) if (inFront(app, tabId)) question.unread = false;
    const resting = app ? restingTabs(app) : new Set();
    const left = tabs.filter((tabId) => !inFront(app, tabId) && !resting.has(tabId));
    if (left.length < tabs.length) useFinished.setState({ tabs: left });
  };
  useView.subscribe(look);
  window.addEventListener("focus", look);
}
