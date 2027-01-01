import type { Account, ChatImage, ChatInfo, ChatItem, ChatTab, Limits, TabState } from "@shared/types";
import type { AgentProcess } from "../env/run";
import type { ChatAgent, ChatProvider } from "./agent";
import { namedModel } from "./choice";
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
  /** It has been said or done just now, and is not told again from a saved conversation. */
  said?(tabId: string, item: ChatItem): void;
}

/** Without the pictures of a result: a chat may have hundreds, and the window asks for those that are looked at. */
export function forWindow(item: ChatItem): ChatItem {
  if (item.type !== "tool" || !item.images) return item;
  const { images, ...rest } = item;
  return { ...rest, pictures: images.length };
}

/** What is known of a chat before its agent has said anything. */
export function firstInfo(tab: ChatTab, { modes }: ChatProvider, hasEarlier: boolean): ChatInfo {
  const { id: tabId, sessionId, model, effort, permissionMode = "" } = tab;
  return {
    ...{ tabId, status: "starting", sessionId, model: namedModel(model), models: [], effort },
    ...{ permissionMode, modes, commands: [], hasEarlier },
  };
}

export const endOf = (process: AgentProcess): Promise<void> =>
  new Promise((resolve) => {
    process.once("exit", () => resolve());
    process.once("error", () => resolve());
  });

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
  /** Those of them that wait for the one who goes on with the conversation, see `switchTo`. */
  held: Set<string>;
  /** The agent is giving back its queue, and nothing may overtake that. */
  holding?: boolean;
  changed: Set<string>;
  timer?: NodeJS.Timeout;
  /** The message that tells the agent what was said before it, until it has answered, see `carrying`. */
  carrier?: { id: string; mark: string; handed: string; isTaken?: boolean };
}
