import { aboutAgent } from "@shared/agents";
import { lastKnowing } from "@shared/session-choice";
import { SAVED_TASKS } from "@shared/tasks";
import { t } from "@shared/texts";
import type { ChatItem, ChatTab } from "@shared/types";
import type { Store } from "../store";
import type { ChatMessage } from "./agent";
import { missedBy } from "./chain";
import { newMark, wrapped } from "./earlier";
import { handoffText } from "./handoff";
import type { Chat } from "./opened";

/** What the agent has to know of the time before it, out of what the chat shows. */
function historyFor(tab: ChatTab, chat: Chat): string {
  const { items, isAll } = missedBy(tab, chat.items);
  const isSince = lastKnowing(tab.before, tab.provider, tab.sessionId) >= 0;
  // It may have been here before for no more than a command.
  const others = tab.before?.filter(({ provider }) => provider !== tab.provider) ?? [];
  const agents = [...new Set(others.map(({ provider }) => aboutAgent(provider).name))].join(", ");
  return handoffText(
    { items, ...(isAll ? { summary: chat.past.summary, hasGap: chat.past.isLeft } : {}) },
    { title: tab.title, agent: agents, intro: isSince ? t().handoff.meanwhile : t().handoff.before(agents) },
  );
}

/**
 * The message as the agent gets it. The first one to an agent that has taken the chat over carries what was said before.
 * A command would take that for a part of itself, so it goes alone and the history stays due.
 */
export function carrying(store: Store, tab: ChatTab, chat: Chat, message: ChatMessage): ChatMessage {
  if (!tab.due || chat.carrier || message.text.trimStart().startsWith("/")) return message;
  // Another try begins the same part.
  const mark = tab.mark ?? newMark();
  const handed = historyFor(tab, chat);
  chat.carrier = { id: message.id, mark, handed };
  store.update(() => (tab.mark = mark));
  return { ...message, text: wrapped(message.text, mark, handed) };
}

/** The agent has the message now. It may still fail with it, so the history stays due until there is an answer. */
export function delivered(store: Store, tab: ChatTab, chat: Chat, messageId: string): void {
  const { carrier } = chat;
  if (!tab.due) return;
  if (carrier?.id === messageId) carrier.isTaken = true;
  store.update(() => {
    tab.due = "begun";
    if (!carrier?.isTaken) tab.first ??= messageId;
  });
}

const isAnswer = ({ id, type }: ChatItem): boolean =>
  id !== SAVED_TASKS && !["user", "notice", "limit", "account", "agent"].includes(type);

/** Whoever answers has read it. */
export function answered(store: Store, tab: ChatTab, chat: Chat, item: ChatItem): void {
  if (!chat.carrier?.isTaken || !isAnswer(item)) return;
  chat.carrier = undefined;
  store.update(() => delete tab.due);
}

/** The turn is over. Without an answer the next message brings the history again. */
export function rested(chat: Chat): void {
  if (chat.carrier?.isTaken) chat.carrier = undefined;
}

/** The agent has answered, though the last run of the app has not learned of it. */
export function recall(store: Store, tab: ChatTab, items: ChatItem[]): void {
  if (!tab.due || !tab.mark) return;
  const from = items.findIndex((item) => item.type === "user" && item.mark === tab.mark);
  if (from >= 0 && items.slice(from).some(isAnswer)) store.update(() => delete tab.due);
}
