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
  chatWidth: ["medium", "narrow", "full"],
  chatDensity: ["airy", "tight"],
  chatText: ["usual", "larger"],
  /** Where a message stands that the agent has not taken yet: above the field, in it, or in the conversation. */
  chatWaiting: ["row", "field", "feed"],
} as const;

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
  chatWidth: "narrow",
  chatDensity: "tight",
  chatText: "usual",
  chatWaiting: "field",
};
