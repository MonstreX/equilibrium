/** What a conversation consists of. */

import type { ProviderId } from "./agents";

export interface ChatImage {
  mediaType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  base64: string;
}

export interface ChatQuestion {
  question: string;
  header: string;
  multiSelect: boolean;
  /** The answer is a password or a key. */
  secret?: boolean;
  options: { label: string; description: string }[];
}

interface Item {
  id: string;
  /** When it was said or begun, in unix milliseconds. Nobody has written it down in some old conversations. */
  at?: number;
  /** The agent has ended its work with this item, and then. Conversations from files do not have it. */
  until?: number;
}

export type ChatItem =
  | (Item & {
      type: "user";
      text: string;
      images?: ChatImage[];
      queued?: boolean;
      /** While it is queued: the agent takes it at its next step, and not only after the answer. */
      joins?: boolean;
      /** What was said with other agents, which has gone to this one together with the message, and its mark. */
      handed?: string;
      mark?: string;
    })
  | (Item & { type: "text"; text: string; streaming?: boolean })
  | (Item & { type: "thinking"; text: string; streaming?: boolean })
  | (Item & {
      type: "tool";
      name: string;
      input: Record<string, unknown>;
      status: "running" | "done" | "error";
      result?: string;
      /** What the action has given back beside words. They stay in the core: the window gets their number and asks for each. */
      images?: ChatImage[];
      pictures?: number;
      parentId?: string;
    })
  | (Item & {
      type: "permission";
      tool: string;
      input: Record<string, unknown>;
      reason?: string;
      /** What "always" would allow from now on; without it there is no such choice. */
      always?: string;
      /** The agent offers no permission for this one time. */
      onlyAlways?: boolean;
      answer?: "allowed" | "always" | "denied";
    })
  | (Item & { type: "question"; questions: ChatQuestion[]; answers?: Record<string, string> })
  | (Item & { type: "limit"; resetsAt: number | null })
  /** From here on this agent has gone on with the chat. */
  | (Item & { type: "agent"; provider: ProviderId; account?: string })
  /** The conversation has gone on under another account. */
  | (Item & { type: "account"; from: string; to: string; at: number })
  | (Item & {
      type: "notice";
      level: "info" | "error";
      text: string;
      /** What is missing. Without it no message gets an answer. */
      needs?: "login" | "install";
    });
