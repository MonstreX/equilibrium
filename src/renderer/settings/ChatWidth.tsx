import { CHAT_WIDTHS } from "@shared/chat-look";
import { t } from "@shared/texts";
import { changeSettings, useSettings } from "../state";
import type { Item } from "./controls";

const STEP = 5;

/** How wide the chat is, in words: the place of the knob alone says little. */
function wordsFor(width: number): string {
  const { usual, narrower, wider, widest } = t().settings.chatWidths;
  if (width === 0) return usual;
  if (width < 0) return narrower(-width);
  return width === CHAT_WIDTHS.max ? widest : wider(width);
}

function ChatWidthField({ id }: { id: string }) {
  const { chatWidth } = useSettings();
  return (
    <span className="setting__slider">
      <output htmlFor={id}>{wordsFor(chatWidth)}</output>
      <input
        id={id}
        type="range"
        {...CHAT_WIDTHS}
        step={STEP}
        value={chatWidth}
        aria-valuetext={wordsFor(chatWidth)}
        onChange={({ target }) => changeSettings({ chatWidth: target.valueAsNumber })}
      />
    </span>
  );
}

export const chatWidth: Item = {
  id: "chatWidth",
  names: ["chatWidth"],
  draw: (field) => <ChatWidthField id={field} />,
};
