import { randomUUID } from "node:crypto";
import { aboutAgent } from "@shared/agents";
import { isQueued } from "@shared/chat";
import { allTasks, SAVED_TASKS, savedTasks } from "@shared/tasks";
import { isChatName } from "@shared/texts/names";
import type { Account, AgentChoices, ChatInfo, ChatItem, ChatTab, ProviderId } from "@shared/types";
import { isNotInstalled } from "../env/find";
import type { Store } from "../store";
import type { ChatOptions } from "./agent";
import { isReplaced } from "./choice";
import type { Chat } from "./opened";

/** Until the user names the tab, it is called by the first message. */
export function nameTab(store: Store, tab: ChatTab, agentName: string, text: string): void {
  const title = text.trim().split("\n")[0].slice(0, 40);
  if (!title || tab.renamed || tab.titled || !isChatName(tab.title, agentName)) return;
  store.update(() => Object.assign(tab, { title, titled: true }));
}

export const joinTexts = (...texts: (string | undefined)[]): string => texts.filter(Boolean).join("\n\n");

/** Characters of an answer that a preview has room for. */
const PREVIEW_LENGTH = 300;

/** Without the commonest marks of Markdown: fences, code, bold text and headings. */
const plain = (text: string): string =>
  text
    .replace(/^\s*(```|~~~).*$/gm, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*(\S[^*\n]*)\*\*/g, "$1")
    .replace(/^#+ /gm, "")
    .trim();

/** The beginning of the last answer of the agent. */
function lastAnswer(items: ChatItem[]): string | undefined {
  const texts = items.flatMap((item) => (item.type === "text" && item.text.trim()) || []);
  return brief(texts.at(-1) ?? "");
}

/** The beginning of a text for a preview, as plain text. */
function brief(text: string): string | undefined {
  const letters = [...plain(text.trim().slice(0, 4 * PREVIEW_LENGTH))];
  if (letters.length <= PREVIEW_LENGTH) return letters.join("") || undefined;
  return `${letters.slice(0, PREVIEW_LENGTH).join("").trimEnd()}…`;
}

/** A word of the conversation itself, not of the app about it. */
export const isSaid = (item: ChatItem): boolean =>
  !isQueued(item) && item.type !== "notice" && item.type !== "account" && item.type !== "agent";

/** Another account comes only with a new agent; the conversation on the screen says since when. */
export function accountNote(items: ChatItem[], before?: Account, now?: Account): ChatItem | undefined {
  if (!before || !now || before.id === now.id || !items.some(isSaid)) return undefined;
  return { id: randomUUID(), type: "account", from: before.name, to: now.name, at: Date.now() };
}

/** The agent has taken the message, and only now it is a part of the conversation. */
export const takenNow = (item: ChatItem & { type: "user" }): ChatItem => ({ ...item, queued: false, at: Date.now() });

/** The agent has these messages, so they do not wait any more. */
export function taken(store: Store, tab: ChatTab, isTaken: (messageId: string) => boolean): void {
  if (!tab.waiting?.some(({ id }) => isTaken(id))) return;
  store.update(() => (tab.waiting = tab.waiting?.filter(({ id }) => !isTaken(id))));
}

/** Keeps in the tab what the agent tells about itself. `told` is what it has told before. */
export function follow(
  store: Store,
  tab: ChatTab,
  chat: Chat,
  patch: Partial<ChatInfo>,
  told: Partial<ChatInfo>,
): void {
  const { permissionMode, status, contextPercent: context, model } = patch;
  if (isReplaced(tab.model, told.model, model)) store.update(() => (tab.model = model));
  // Without a choice the mode comes from the user's settings; a change of it belongs to this conversation.
  const before = tab.permissionMode ?? told.permissionMode;
  if (permissionMode && before && permissionMode !== before) store.update(() => (tab.permissionMode = permissionMode));
  if (context !== undefined && context !== tab.context) store.update(() => (tab.context = context));
  // The answer is complete, so the agent had the message that has started it.
  if (status === "idle") taken(store, tab, (id) => !chat.items.some((item) => item.id === id && isQueued(item)));
}

/** What was missing may be there now: the next message will show it. */
export const withoutNeeds = (items: ChatItem[]): ChatItem[] =>
  items.map((item) => (item.type === "notice" && item.needs ? { ...item, needs: undefined } : item));

/** Why an agent does not work, unless this stands there already: another try may fail in the same way. */
export function failNote(items: ChatItem[], error: Error): ChatItem | undefined {
  const needs = isNotInstalled(error) ? "install" : undefined;
  const last = items.findLast((item) => !isQueued(item));
  if (needs && last?.type === "notice" && last.needs === needs) return undefined;
  return { id: randomUUID(), type: "notice", level: "error", text: error.message, needs };
}

/** The tab may be gone. */
function chatTab(store: Store, tabId: string): ChatTab | undefined {
  const tab = store.state.tabs.find(({ id }) => id === tabId);
  return tab?.kind === "chat" ? tab : undefined;
}

/** What a new conversation of an agent begins with. Permissions that the agent does not have are no choice. */
export function freshOptions({ state }: Pick<Store, "state">, provider: ProviderId): ChatOptions {
  const { model, effort, permissionMode = "" } = state.settings.newChats[provider] ?? {};
  const { modes } = aboutAgent(provider);
  const isKnown = modes.length === 0 || modes.includes(permissionMode);
  return { model, effort, permissionMode: (isKnown && permissionMode) || undefined };
}

/** The settings offer them also while no agent runs. */
export function keepChoices(store: Store, provider: ProviderId, info: ChatInfo): void {
  const { models, efforts, modes, modeNames } = info;
  if (models.length === 0 && modes.length === 0) return;
  const now: AgentChoices = { models, efforts, modes, modeNames };
  if (JSON.stringify(now) === JSON.stringify(store.state.agentChoices[provider])) return;
  store.update((state) => (state.agentChoices[provider] = now));
}

export function saveDraft(store: Store, tabId: string, text: string): void {
  const tab = chatTab(store, tabId);
  if (tab && (tab.draft ?? "") !== text) store.update(() => (tab.draft = text || undefined));
}

/** Not the draft itself: the user goes on with something else first. */
export function keepShelf(store: Store, tabId: string, text: string): void {
  const tab = chatTab(store, tabId);
  if (tab) store.update(() => (tab.shelf = text || undefined));
}

export function closeTasks(store: Store, tabId: string): void {
  const tab = chatTab(store, tabId);
  if (tab) store.update(() => (tab.tasksClosed = true));
}

/** The files of the agents may hold the beginning of the list too far back, or not at all. */
export function keepTasks(store: Store, tabId: string, items: ChatItem[]): void {
  const tab = chatTab(store, tabId);
  if (!tab) return;
  const tasks = allTasks(items);
  if (JSON.stringify(tasks) === JSON.stringify(tab.tasks ?? [])) return;
  store.update(() => Object.assign(tab, { tasks: tasks.length > 0 ? tasks : undefined, tasksClosed: undefined }));
}

/** The conversation of a tab with the list as the tab knows it, which is better than what its file has told. */
export function withTasks(items: ChatItem[], { tasks = [] }: ChatTab): ChatItem[] {
  const known = savedTasks(tasks);
  return known ? [...items.filter(({ id }) => id !== SAVED_TASKS), known] : items;
}

/** For the preview of the tab while its project is inactive. */
export function keepAnswer(store: Store, tabId: string, items: ChatItem[]): void {
  const tab = chatTab(store, tabId);
  if (tab) store.update(() => (tab.last = lastAnswer(items)));
}
