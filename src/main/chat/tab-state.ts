import { isQueued } from "@shared/chat";
import type { ChatInfo, ChatItem, TabState } from "@shared/types";

const TAB_STATES: Record<ChatInfo["status"], TabState> = {
  starting: "idle",
  idle: "idle",
  working: "working",
  attention: "attention",
  closed: "exited",
  error: "error",
};

/** After its answer the agent may still have work in the background, for example a server that never ends. */
export const tabStateOf = ({ status, background }: ChatInfo): TabState =>
  status === "idle" && background?.length ? "background" : TAB_STATES[status];

/** The states of the tabs with a chat, as they were told last. */
export class TabStates {
  private readonly known = new Map<string, TabState>();

  all(): Record<string, TabState> {
    return Object.fromEntries(this.known);
  }

  forget(tabId: string): void {
    this.known.delete(tabId);
  }

  /** The new state if it is another one, and whether an agent has worked there since the last rest. */
  change(tabId: string, info: ChatInfo, items: ChatItem[], isCutOff: boolean) {
    const state = tabStateOf(info);
    const before = this.known.get(tabId);
    if (before === state) return undefined;
    this.known.set(tabId, state);
    const worked = before === "working" || before === "attention";
    // With messages in its queue the agent only takes a breath between two turns.
    const goesOn = isCutOff || (info.status === "idle" && items.some(isQueued));
    return { state, acted: state === "attention" || (worked && !goesOn) };
  }
}
