import type { ChatItem } from "@shared/types";
import { useRef } from "react";
import { useChats } from "./store";

/** What the user has sent, the oldest first; the same text twice in a row counts once. */
export const sentIn = (items: ChatItem[]): string[] =>
  items
    .flatMap((item) => (item.type === "user" && item.text.trim() ? [item.text] : []))
    .filter((text, place, all) => text !== all[place - 1]);

/** The place after a step with an arrow key, or `null` if the key belongs to the text. `all.length`: the empty field. */
export function stepIn(all: string[], place: number | null, text: string, key: string): number | null {
  // As soon as the text is another one, the arrows move in it.
  const isWalking = place !== null && all[place] === text;
  if (key === "ArrowUp" && (isWalking || text === "")) {
    const from = isWalking ? place : all.length;
    return from > 0 ? from - 1 : null;
  }
  return key === "ArrowDown" && isWalking ? place + 1 : null;
}

/** The arrow keys bring back what was sent, as in a terminal. */
export function useSent(tabId: string, put: (text: string, caret: number) => void) {
  const place = useRef<number | null>(null);
  /** Any other key, or a click into the text. */
  const stop = () => {
    place.current = null;
  };
  const step = (key: string, text: string): boolean => {
    if (key !== "ArrowUp" && key !== "ArrowDown") {
      stop();
      return false;
    }
    const all = sentIn(useChats.getState().chats[tabId]?.items ?? []);
    const next = stepIn(all, place.current, text, key);
    if (next === null) return false;
    const wanted = all[next] ?? "";
    place.current = next < all.length ? next : null;
    put(wanted, wanted.length);
    return true;
  };
  return { step, stop };
}
