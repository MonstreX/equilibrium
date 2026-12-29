import type { Account, ChatImage, ChatInfo, ChatItem, Limits, TabState } from "@shared/types";
import type { ChatAgent, ChatProvider } from "./agent";
import type { Past } from "./past";

export interface ChatEvents {
  info(info: ChatInfo): void;
  item(tabId: string, item: ChatItem): void;
  /** `hasEarlier`: something is before these items. */
  reset(tabId: string, items: ChatItem[], hasEarlier: boolean): void;
  returned(tabId: string, message: { text: string; images: ChatImage[] }): void;
  /** `acted`: an agent has worked there since the last rest. */
  state(tabId: string, state: TabState, acted: boolean): void;
  limits(account: Account, limits: Pick<Limits, "fiveHour" | "weekly">): void;
}

/** A chat that has been opened since the start of the app. */
export interface Chat {
  provider: ChatProvider;
  items: ChatItem[];
  past: Past;
  info: ChatInfo;
  /** The agent has a file of this conversation. */
  saved: boolean;
  agent?: ChatAgent;
  /** The one the last agent has worked under. */
  account?: Account;
  ended?: Promise<void>;
  /** Messages that have not been given to an agent yet: it is still being started. */
  unsent: Set<string>;
  changed: Set<string>;
  timer?: NodeJS.Timeout;
}
