/** What the core asks of the process with the window, which has the pages, and what it hears back. */

export interface Size {
  width: number;
  height: number;
}

/** An element by its number in the last reading, or a point of the page. */
export interface Target {
  ref?: number;
  x?: number;
  y?: number;
}

export type Command =
  /** Only waits for a page on its way and tells whether its site needs a permission. */
  | { do: "look" }
  /** An address, or `back`, `forward` and `reload`. */
  | { do: "open"; url: string }
  | { do: "read" }
  | { do: "screenshot" }
  | { do: "click"; target: Target; times: number; button: "left" | "right" }
  | { do: "type"; text: string; ref?: number; replace?: boolean; submit?: boolean }
  | { do: "press"; key: string }
  | { do: "scroll"; target: Target; right: number; down: number }
  | { do: "evaluate"; code: string }
  | { do: "log"; kind: "console" | "requests" }
  | { do: "resize"; size: Size | null };

const HISTORY = ["back", "forward", "reload"] as const;

/** What `open` takes besides an address. */
export const isHistory = (url: string): url is (typeof HISTORY)[number] => (HISTORY as readonly string[]).includes(url);

export interface Order {
  id: string;
  tabId: string;
  command: Command;
  /**
   * The sites the agent may work with besides the user's own computer. On any other one, also one in a frame of the
   * page, nothing is done. Without the list the site does not matter.
   */
  sites?: string[];
}

export type Answer = string | { data: string; note?: string };

export interface Report {
  /** Where the page is now, see `siteOf`. */
  site: string | null;
  /** Address and title of the page, and what has happened besides. */
  about: string;
  answer?: Answer;
  /** Nothing has been done, because this site is not in the list of the order. */
  needs?: string;
  /** Why the action has failed. */
  failure?: string;
}

export type Outcome = { report: Report } | { problem: string };
