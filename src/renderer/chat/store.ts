import { mergeItem } from "@shared/chat";
import { restingTabs } from "@shared/inactive";
import { t } from "@shared/texts";
import type { AppState, ChatImage, ChatInfo, ChatItem, ChatTab } from "@shared/types";
import { create } from "zustand";
import { dropHere, keepHere, keptHere } from "../kept";
import { serverOfTab } from "../machines";
import { bridge, useView } from "../state";
import { Unsent } from "../unsent";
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

/** A draft of an earlier window. `known`: the texts its core may have had for it, see `sentTexts`. */
interface KeptDraft {
  text: string;
  known: string[];
}

/** The text is saved this long after a change, also if the user goes on typing. */
const SAVE_MS = 300;
const typed = new Unsent<KeptDraft>("chat", SAVE_MS, {
  send: sendDraft,
  content: (tabId) => {
    const { text } = draftOf(tabId);
    return { text, known: [...(sentTexts.get(tabId) ?? []), text] };
  },
  putBack: (tabId, { text, known }) => {
    sentTexts.set(tabId, known);
    setDraft(tabId, { text });
    giveBack(tabId, toldDrafts.get(tabId) ?? "");
  },
});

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

/** The texts the core may have as the draft of a chat: the last one that has surely arrived, and those after it. */
const sentTexts = new Map<string, string[]>();

function sendDraft(tabId: string): Promise<unknown> {
  const { text } = draftOf(tabId);
  const sent = sentTexts.get(tabId) ?? [];
  if (sent.at(-1) !== text) sentTexts.set(tabId, [...sent, text]);
  const sending = bridge.invoke("chatDraft", tabId, text);
  const arrived = () => {
    const known = sentTexts.get(tabId) ?? [];
    sentTexts.set(tabId, known.slice(Math.max(known.indexOf(text), 0)));
  };
  // Whoever has asked for it hears of a failure.
  sending.then(arrived, () => undefined);
  return sending;
}

/** The draft of every chat on a server, as its core has told it last. */
const toldDrafts = new Map<string, string>();

/**
 * A message that its agent has not taken goes back to the draft. If that happens while nobody is connected, only the state
 * tells it, and the window with a draft of its own would neither show it nor keep it.
 */
function takeGivenBack(app: AppState): void {
  for (const { id, kind } of app.tabs) {
    if (kind !== "chat" || serverOfTab(id, app) === null) continue;
    const told = savedText(app, id);
    const isNew = toldDrafts.get(id) !== told;
    toldDrafts.set(id, told);
    if (isNew) giveBack(id, told);
  }
}

/** What stands in the draft of the core before every text that this window has sent goes in front of the own draft. */
function giveBack(tabId: string, told: string): void {
  const own = useChats.getState().drafts[tabId];
  if (!own) return;
  // The core may also give back a message whose call was cut off, and that one is in the field already.
  const mine = [...(sentTexts.get(tabId) ?? []), doubtOf(tabId)?.text ?? "", own.text];
  const known = mine.filter((text) => told === text || told.endsWith(`\n\n${text}`));
  const text = told.slice(0, told.length - Math.max(0, ...known.map(({ length }) => length))).trimEnd();
  // The window may have been told of it already.
  if (text && own.text !== text && !own.text.startsWith(`${text}\n\n`)) returnToDraft(tabId, { text, images: [] });
}

export function setDraft(tabId: string, patch: Partial<Draft>): void {
  typed.note(tabId);
  if (!sentTexts.has(tabId)) sentTexts.set(tabId, [savedText(useView.getState().app, tabId)]);
  const draft = { ...draftOf(tabId), ...patch };
  useChats.setState(({ drafts }) => ({ drafts: { ...drafts, [tabId]: draft } }));
  if (patch.text === "") typed.now(tabId);
  else if (patch.text !== undefined) typed.soon(tabId);
}

/** A message that may have arrived although the call for it has failed. */
interface Doubt {
  text: string;
  /** How many pictures have come back with it. */
  images: number;
  /** How often the chat had it before. */
  before: number;
}
const doubts = new Map<string, Doubt>();
/** The text stays on this computer for the next window, and so does the doubt about it. */
const doubtPlace = (tabId: string) => `doubt:${tabId}` as const;

function setDoubt(tabId: string, server: string, doubt: Doubt): void {
  doubts.set(tabId, doubt);
  // Pictures do not outlive the window.
  keepHere(doubtPlace(tabId), server, { ...doubt, images: 0 });
}

const doubtOf = (tabId: string) => doubts.get(tabId) ?? (keptHere(doubtPlace(tabId)) as Doubt | undefined);

function takeDoubt(tabId: string): Doubt | undefined {
  const doubt = doubtOf(tabId);
  doubts.delete(tabId);
  dropHere(doubtPlace(tabId));
  return doubt;
}

const timesIn = (items: ChatItem[], text: string): number =>
  items.filter((item) => item.type === "user" && item.text.trim() === text.trim()).length;

/** Gives a message to the agent. If that fails it comes back into the field. */
export async function sendToAgent(tabId: string, message: Draft): Promise<void> {
  const before = timesIn(useChats.getState().chats[tabId]?.items ?? [], message.text);
  takeDoubt(tabId);
  try {
    await bridge.invoke("chatSend", tabId, message);
  } catch (error) {
    returnToDraft(tabId, message);
    // The connection may have been cut before the answer: the chat tells whether the message has arrived.
    const server = serverOfTab(tabId);
    if (server !== null) setDoubt(tabId, server, { text: message.text, images: message.images.length, before });
    throw error;
  }
}

/** The chat has been read anew. A message that has arrived after all must not wait in the field to be sent again. */
function settleDoubt(tabId: string, items: ChatItem[]): void {
  const doubt = takeDoubt(tabId);
  if (!doubt || timesIn(items, doubt.text) <= doubt.before) return;
  const { text, images } = draftOf(tabId);
  // What has been typed and added since stands after it.
  if (!text.startsWith(doubt.text)) return;
  setDraft(tabId, { text: text.slice(doubt.text.length).trimStart(), images: images.slice(doubt.images) });
}

/** The window is about to go, or the conversation moves to a terminal. */
export const saveDrafts = (): void => typed.all();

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
    .then((chat) => {
      useChats.setState(({ chats }) => ({ chats: { ...chats, [tabId]: withEarlier(chats[tabId], chat) } }));
      settleDoubt(tabId, chat.items);
    })
    .catch((error: Error) => setFailed(error.message || t().chat.unknownReason));
}

/** The app tells only the end of a conversation. Older messages the user has asked for stay in front of it. */
function withEarlier(known: OpenChat | undefined, chat: OpenChat): OpenChat {
  const [first] = chat.items;
  const place = known && first ? known.items.findIndex(({ id }) => id === first.id) : -1;
  if (!known || place < 1) return chat;
  const { hasEarlier } = known.info;
  return { info: { ...chat.info, hasEarlier }, items: [...known.items.slice(0, place), ...chat.items] };
}

/**
 * A conversation with its pictures is large, and a closed tab never comes back under its number. That of an inactive
 * project comes back, and one of a server that is out of reach, but their conversations are read anew.
 */
function forgetClosed(app: AppState): void {
  takeGivenBack(app);
  const open = typed.follow(app);
  for (const texts of [sentTexts, toldDrafts]) for (const id of texts.keys()) if (!open.has(id)) texts.delete(id);
  const resting = restingTabs(app);
  const running = new Set(app.tabs.flatMap(({ id }) => (resting.has(id) ? [] : [id])));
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
