import { aboutAgent } from "@shared/agents";
import { canJoin } from "@shared/chat";
import { t } from "@shared/texts";
import type { ChatImage, ProviderId } from "@shared/types";
import { useEffect, useRef } from "react";
import { IconButton } from "../components/IconButton";
import { send, useSettings } from "../state";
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
  provider: ProviderId;
  /** What is in the field. */
  text: string;
  working: boolean;
  /** Another agent or account goes on after this answer, and gets what is sent until then. */
  isLeaving: boolean;
  empty: boolean;
  onSend(): void;
}

/** Whether a message goes into the running answer, and if not although the user wants it so, why. */
export function wayDuringWork(provider: ProviderId, text: string, wantsAnswer: boolean, isLeaving: boolean) {
  const { onlyQueue, forNext, commandWaits } = t().chat;
  const joins = wantsAnswer && !isLeaving && canJoin(provider, text);
  if (!wantsAnswer || joins) return { joins, reason: undefined };
  return { joins, reason: isLeaving ? forNext : aboutAgent(provider).takesDuringWork ? commandWaits : onlyQueue };
}

export function SendButtons({ tabId, provider, text, working, isLeaving, empty, onSend }: SendProps) {
  const { joins, reason } = wayDuringWork(provider, text, useSettings().duringWork === "answer", isLeaving);
  const { send: usual, toAnswer, toQueue } = t().chat;
  const during = joins ? toAnswer : toQueue;
  return (
    <>
      {working && <IconButton icon="stop" label={t().words.stop} onClick={() => send("chatInterrupt", tabId)} />}
      <IconButton
        icon={working && !joins ? "queue" : "up"}
        label={working ? during : usual}
        title={working && reason ? `${during}. ${reason}` : undefined}
        className="icon-button--main composer__send"
        disabled={empty}
        onClick={onSend}
      />
    </>
  );
}
