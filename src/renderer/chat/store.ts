import { mergeItem } from "@shared/chat";
import { restingTabs } from "@shared/inactive";
import { t } from "@shared/texts";
import type { AppState, ChatImage, ChatInfo, ChatItem, ChatTab } from "@shared/types";
import { create } from "zustand";
import { bridge, showError, useView } from "../state";
import { onlyOpen } from "./forget";

export interface OpenChat {
  info: ChatInfo;
  items: ChatItem[];
}

export interface Draft {
  text: string;
  images: ChatImage[];
}

/** A side question; it has neither an answer nor a problem while the agent thinks. */
export interface Exchange {
  id: string;
  question: string;
  answer?: string;
  unfinished?: boolean;
  problem?: string;
}

interface ChatsView {
  chats: Record<string, OpenChat>;
  /** Why chats could not be opened. */
  failed: Record<string, string>;
  /** What the user has typed but not sent yet; it outlives a change of the tab. */
  drafts: Record<string, Draft>;
  /** Where the user has folded the tasks of the agent. */
  foldedTasks: Record<string, boolean>;
  /** The same for the work in the background. */
  foldedWork: Record<string, boolean>;
  /** Side questions of the chats whose panel is open. */
  asides: Record<string, Exchange[]>;
}

/** The text is saved this long after a change, also if the user goes on typing. */
const SAVE_MS = 300;
const unsaved = new Map<string, number>();

export const useChats = create<ChatsView>(() => ({
  chats: {},
  failed: {},
  drafts: {},
  foldedTasks: {},
  foldedWork: {},
  asides: {},
}));

export function foldTasks(tabId: string, folded: boolean): void {
  useChats.setState(({ foldedTasks }) => ({ foldedTasks: { ...foldedTasks, [tabId]: folded } }));
}

export function foldWork(tabId: string, folded: boolean): void {
  useChats.setState(({ foldedWork }) => ({ foldedWork: { ...foldedWork, [tabId]: folded } }));
}

/** The text that was saved before the start of the app or the window. */
function savedText(app: AppState | null, tabId: string): string {
  const tab = app?.tabs.find(({ id }) => id === tabId);
  return (tab?.kind === "chat" && tab.draft) || "";
}

export function useDraft(tabId: string): Draft {
  const own = useChats((view) => view.drafts[tabId]);
  const saved = useView((view) => savedText(view.app, tabId));
  return own ?? { text: saved, images: [] };
}

/** The draft as it is now, not as it was at the last rendering. */
export function draftOf(tabId: string): Draft {
  return useChats.getState().drafts[tabId] ?? { text: savedText(useView.getState().app, tabId), images: [] };
}

function saveDraft(tabId: string): void {
  window.clearTimeout(unsaved.get(tabId));
  unsaved.delete(tabId);
  bridge.invoke("chatDraft", tabId, draftOf(tabId).text).catch(showError);
}

export function setDraft(tabId: string, patch: Partial<Draft>): void {
  const draft = { ...draftOf(tabId), ...patch };
  useChats.setState(({ drafts }) => ({ drafts: { ...drafts, [tabId]: draft } }));
  if (patch.text === "") saveDraft(tabId);
  else if (patch.text !== undefined && !unsaved.has(tabId)) {
    unsaved.set(
      tabId,
      window.setTimeout(() => saveDraft(tabId), SAVE_MS),
    );
  }
}

/** Does not wait for the timers: the window is about to go, or the conversation moves to a terminal. */
export function saveDrafts(): void {
  for (const tabId of [...unsaved.keys()]) saveDraft(tabId);
}

/** A message that has not reached the agent goes back in front of what has been typed since. */
export function returnToDraft(tabId: string, { text, images }: Draft): void {
  const draft = draftOf(tabId);
  setDraft(tabId, {
    text: [text, draft.text].filter(Boolean).join("\n\n"),
    images: [...images, ...draft.images],
  });
}

function change(tabId: string, update: (chat: OpenChat) => OpenChat): void {
  useChats.setState((view) => {
    const chat = view.chats[tabId];
    // Before the first answer of `chatOpen` there is nothing to change: the answer holds everything.
    return chat ? { chats: { ...view.chats, [tabId]: update(chat) } } : view;
  });
}

/** Puts older messages in front. The window may have some of them already, if it has just been loaded anew. */
export function showEarlier(tabId: string, older: { items: ChatItem[]; hasEarlier: boolean }): void {
  change(tabId, (chat) => {
    const known = new Set(chat.items.map(({ id }) => id));
    const items = [...older.items.filter(({ id }) => !known.has(id)), ...chat.items];
    return { ...chat, items, info: { ...chat.info, hasEarlier: older.hasEarlier } };
  });
}

/** Shows the past conversations of the agent of this chat. */
export function showConversations({ id, projectId, provider, accountId }: ChatTab, query = ""): void {
  useView.setState({
    session: { page: "continue", projectId, provider, query, from: id, ...(accountId ? { accountId } : {}) },
  });
}

/** Whether nothing has been said in the chat yet and nothing has been prepared for it. */
export function isUnused(tabId: string): boolean {
  const { text, images } = draftOf(tabId);
  const tab = useView.getState().app?.tabs.find(({ id }) => id === tabId);
  if (tab?.kind === "chat" && tab.shelf) return false;
  return useChats.getState().chats[tabId]?.items.length === 0 && !text.trim() && images.length === 0;
}

export function loadChat(tabId: string): void {
  const setFailed = (reason: string) => useChats.setState(({ failed }) => ({ failed: { ...failed, [tabId]: reason } }));
  setFailed("");
  bridge
    .invoke("chatOpen", tabId)
    .then((chat) => useChats.setState(({ chats }) => ({ chats: { ...chats, [tabId]: chat } })))
    .catch((error: Error) => setFailed(error.message || t().chat.unknownReason));
}

/**
 * A conversation with its pictures is large, and a closed tab never comes back under its number. That of an inactive
 * project comes back, but its conversation is read anew.
 */
function forgetClosed(app: AppState): void {
  const open = new Set(app.tabs.map(({ id }) => id));
  const resting = restingTabs(app);
  const running = new Set([...open].filter((id) => !resting.has(id)));
  for (const [tabId, timer] of unsaved) {
    if (open.has(tabId)) continue;
    window.clearTimeout(timer);
    unsaved.delete(tabId);
  }
  const { chats, failed, drafts, foldedTasks, foldedWork, asides } = useChats.getState();
  useChats.setState({
    chats: onlyOpen(chats, running),
    failed: onlyOpen(failed, running),
    drafts: onlyOpen(drafts, open),
    foldedTasks: onlyOpen(foldedTasks, open),
    foldedWork: onlyOpen(foldedWork, open),
    asides: onlyOpen(asides, running),
  });
}

export function connectChats(): void {
  bridge.on("state", forgetClosed);
  // An event may come after the answer to a question that was asked later. So it does not tell whether older messages are
  // left: only what brings the messages themselves does.
  bridge.on("chatInfo", (info) =>
    change(info.tabId, (chat) => ({ ...chat, info: { ...info, hasEarlier: chat.info.hasEarlier } })),
  );
  bridge.on("chatItem", ({ tabId, item }) =>
    change(tabId, (chat) => ({ ...chat, items: mergeItem(chat.items, item) })),
  );
  bridge.on("chatReset", ({ tabId, items, hasEarlier }) =>
    change(tabId, (chat) => ({ ...chat, items, info: { ...chat.info, hasEarlier } })),
  );
  bridge.on("chatReturned", ({ tabId, ...message }) => returnToDraft(tabId, message));
  window.addEventListener("pagehide", saveDrafts);
  document.addEventListener("visibilitychange", saveDrafts);
}
