import type { AppState, ChatTab } from "@shared/types";
import { useView } from "../state";

/** The chat the user has seen last in each project. */
const shown = new Map<string, string>();

function see({ tabs, activeTabs }: AppState): void {
  for (const [projectId, tabId] of Object.entries(activeTabs)) {
    if (tabs.some(({ id, kind }) => id === tabId && kind === "chat")) shown.set(projectId, tabId);
  }
}

export function connectLastChats(): void {
  useView.subscribe(({ app }, before) => {
    if (app && app !== before.app) see(app);
  });
}

/** Where something for the chat goes: the one that was seen last in the project, else the last one of its tabs. */
export function chatOf({ tabs }: Pick<AppState, "tabs">, projectId: string, last = shown.get(projectId)) {
  const chats = tabs.filter((tab): tab is ChatTab => tab.kind === "chat" && tab.projectId === projectId);
  return chats.find(({ id }) => id === last) ?? chats.at(-1);
}
