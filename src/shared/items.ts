/** What a conversation consists of. */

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
}

export type ChatItem =
  | (Item & { type: "user"; text: string; images?: ChatImage[]; queued?: boolean })
  | (Item & { type: "text"; text: string; streaming?: boolean })
  | (Item & { type: "thinking"; text: string; streaming?: boolean })
  | (Item & {
      type: "tool";
      name: string;
      input: Record<string, unknown>;
      status: "running" | "done" | "error";
      result?: string;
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
  /** The conversation has gone on under another account. */
  | (Item & { type: "account"; from: string; to: string; at: number })
  | (Item & {
      type: "notice";
      level: "info" | "error";
      text: string;
      /** What is missing. Without it no message gets an answer. */
      needs?: "login" | "install";
    });
