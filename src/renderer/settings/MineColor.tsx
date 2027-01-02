import { CHAT_LOOK } from "@shared/chat-look";
import { t } from "@shared/texts";
import { changeSettings, useSettings } from "../state";

/** The colour of the user's own messages. `id`: the chosen one has it, so a click on the title leads there. */
export function MineColor({ id }: { id: string }) {
  const { chatMineColor } = useSettings();
  return (
    <div className="swatches" role="radiogroup" aria-label={t().settings.items.chatMineColor}>
      {CHAT_LOOK.chatMineColor.map((color) => {
        const isChosen = color === chatMineColor;
        const name = t().settings.chatStyle.chatMineColor[color];
        return (
          <label key={color} className="swatches__one" title={name}>
            <input
              id={isChosen ? id : undefined}
              type="radio"
              name={id}
              aria-label={name}
              checked={isChosen}
              onChange={() => changeSettings({ chatMineColor: color })}
            />
            <span className={`swatches__color swatches__color--${color}`} />
          </label>
        );
      })}
    </div>
  );
}
