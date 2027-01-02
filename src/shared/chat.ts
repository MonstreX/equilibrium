import { aboutAgent } from "./agents";
import type { ChatItem, ProviderId } from "./types";

/** A message the agent has not taken yet. */
export const isQueued = (item: ChatItem): item is Extract<ChatItem, { type: "user" }> =>
  item.type === "user" && item.queued === true;

/** Whether the agent can take it into an answer that is under way. Commands always wait for the end. */
export const canJoin = (provider: ProviderId, text: string): boolean =>
  aboutAgent(provider).takesDuringWork && !text.trimStart().startsWith("/");

/** With its time. A new one has begun `now`; of an old one without a time nobody knows it. */
export function timed(items: ChatItem[], item: ChatItem, now: number | undefined): ChatItem {
  const known = items.find(({ id }) => id === item.id);
  const [at, until] = [item.at ?? known?.at ?? now, item.until ?? known?.until];
  return { ...item, ...(at !== undefined && { at }), ...(until !== undefined && { until }) };
}

/**
 * Adds an item or replaces the one with the same id. Messages the agent has not taken yet stay at the end;
 * once taken, a message moves to the place where the conversation has come to.
 */
export function mergeItem(items: ChatItem[], item: ChatItem): ChatItem[] {
  const index = items.findIndex(({ id }) => id === item.id);
  if (index >= 0 && isQueued(items[index]) === isQueued(item)) return items.with(index, item);
  const others = index >= 0 ? items.toSpliced(index, 1) : items;
  const queue = others.findIndex(isQueued);
  if (queue < 0 || isQueued(item)) return [...others, item];
  return others.toSpliced(queue, 0, item);
}
