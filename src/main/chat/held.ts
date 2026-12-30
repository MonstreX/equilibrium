import { isQueued } from "@shared/chat";
import type { Chat } from "./opened";

/** The messages that wait for the one who goes on. */
export const heldIn = ({ items, held }: Chat) => items.filter(isQueued).filter(({ id }) => held.has(id));

/** The numbers of those that the agent has got but not begun with. */
export const queueOf = ({ items, unsent }: Chat): string[] =>
  items.flatMap((item) => (isQueued(item) && !unsent.has(item.id) ? [item.id] : []));

/** They are not for this agent any more, or not yet. */
export function letGo(chat: Chat, ids: string[]): void {
  for (const id of ids) for (const set of [chat.unsent, chat.held]) set.delete(id);
}

/** They are for the next one, whatever this agent still says about them. */
export function hold(chat: Chat, ids: string[]): void {
  for (const id of ids) for (const set of [chat.unsent, chat.held]) set.add(id);
  if (chat.carrier && ids.includes(chat.carrier.id)) chat.carrier = undefined;
}
