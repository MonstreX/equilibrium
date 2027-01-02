/** What the user can choose of the look of a chat, with all values. The style sheets read them from the root element. */
export const CHAT_LOOK = {
  /** The place of the user's own messages. */
  chatMine: ["right", "left", "full"],
  chatMineLook: ["block", "bar", "text", "cloud"],
  chatMineColor: ["neutral", "blue", "green", "violet", "sand", "rose"],
  /** What is around an action or a thought that was opened. */
  chatOpened: ["frame", "line", "none", "card"],
  /** The part with the text field. */
  chatBottom: ["full", "field", "line", "card"],
  /** Time and the button to copy below a message: with the pointer at the left or the right, or always. */
  chatSigns: ["left", "right", "always"],
  /** Limits and context in the middle of the status bar, or in the chat below its field. */
  chatLimits: ["words", "bars", "numbers", "chat"],
  chatDensity: ["airy", "tight"],
  chatText: ["usual", "larger"],
  /** Where a message stands that the agent has not taken yet: above the field, in it, or in the conversation. */
  chatWaiting: ["row", "field", "feed"],
  /** Headings, bold words, code and the numbers of lists in colours of their own, as in a terminal. */
  chatColors: ["colored", "plain"],
  /** While the agent works: a line with the time at the end, whose result stays there, or a sign beside the line it is at. */
  chatWork: ["line", "loader"],
  /** The sign of work in all places, not only in chats. */
  chatLoader: ["squares", "ring", "balls"],
} as const;

/**
 * The width of the conversation: 0 is the usual one, below that it is narrower by so many per cent, and above it goes on to
 * the widest, which is 90 % of the window. See `--chat-column`.
 */
export const CHAT_WIDTHS = { min: -20, max: 100 } as const;

/** On 2.1.2027 there were three widths for a day. */
export function chatWidthOf(saved: unknown): number {
  if (typeof saved === "number") return saved;
  return saved === "full" ? CHAT_WIDTHS.max : saved === "medium" ? 20 : 0;
}

export type ChatLook = { -readonly [Name in keyof typeof CHAT_LOOK]: (typeof CHAT_LOOK)[Name][number] };

export const CHAT_LOOK_NAMES = Object.keys(CHAT_LOOK) as (keyof ChatLook)[];

export const USUAL_CHAT_LOOK: ChatLook = {
  chatMine: "full",
  chatMineLook: "bar",
  chatMineColor: "blue",
  chatOpened: "line",
  chatBottom: "full",
  chatSigns: "right",
  chatLimits: "bars",
  chatDensity: "tight",
  chatText: "usual",
  chatWaiting: "field",
  chatColors: "colored",
  chatWork: "line",
  chatLoader: "squares",
};
