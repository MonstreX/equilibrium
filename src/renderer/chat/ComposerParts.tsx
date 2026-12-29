import { t } from "@shared/texts";
import type { ChatImage } from "@shared/types";
import { useEffect, useRef } from "react";
import { IconButton } from "../components/IconButton";
import { send } from "../state";
import { withKeys } from "./pictures";
import { setDraft } from "./store";

export interface Choice {
  /** What goes into the text. */
  value: string;
  name: string;
  description?: string;
}

interface ChoicesProps {
  choices: Choice[];
  marked: number;
  onChoose(choice: Choice): void;
}

export function Choices({ choices, marked, onChoose }: ChoicesProps) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[marked]?.scrollIntoView({ block: "nearest" });
  }, [marked]);
  return (
    <ul className="composer__choices" ref={list}>
      {choices.map((choice, index) => (
        <li key={choice.name}>
          <button
            type="button"
            className={`menu__item composer__choice${index === marked ? " composer__choice--marked" : ""}`}
            tabIndex={-1}
            // The text must keep the focus.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChoose(choice)}
          >
            {choice.name}
            {choice.description && <span className="composer__description">{choice.description}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Pictures({ tabId, images }: { tabId: string; images: ChatImage[] }) {
  if (images.length === 0) return null;
  return (
    <ul className="pictures">
      {withKeys(images).map(({ key, image }) => (
        <li key={key} className="pictures__item">
          <img
            className="pictures__image"
            src={`data:${image.mediaType};base64,${image.base64}`}
            alt={t().chat.attachment}
          />
          <IconButton
            icon="close"
            label={t().chat.removePicture}
            onClick={() => setDraft(tabId, { images: images.filter((other) => other !== image) })}
          />
        </li>
      ))}
    </ul>
  );
}

interface SendProps {
  tabId: string;
  working: boolean;
  empty: boolean;
  onSend(): void;
}

export function SendButtons({ tabId, working, empty, onSend }: SendProps) {
  return (
    <>
      {working && <IconButton icon="stop" label={t().words.stop} onClick={() => send("chatInterrupt", tabId)} />}
      <IconButton
        icon={working ? "queue" : "up"}
        label={working ? t().chat.toQueue : t().chat.send}
        className="icon-button--main composer__send"
        disabled={empty}
        onClick={onSend}
      />
    </>
  );
}
