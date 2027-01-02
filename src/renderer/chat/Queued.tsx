import { aboutAgent } from "@shared/agents";
import { canJoin } from "@shared/chat";
import { t } from "@shared/texts";
import type { ChatItem, ChatTab } from "@shared/types";
import { useState } from "react";
import { bridge, showError } from "../state";

export type QueuedItem = Extract<ChatItem, { type: "user" }>;

interface Props {
  item: QueuedItem;
  tab?: ChatTab;
  /** The message goes back into the field. */
  onBack?(): void;
}

/** Says when the agent gets a message that waits, lets it go there before the answer has ended, and takes it back. */
export function Queued({ item, tab, onBack }: Props) {
  const [isAsked, setAsked] = useState(false);
  const ask = (call: "chatSendNow" | "chatTakeBack", id: string) => {
    setAsked(true);
    return bridge
      .invoke(call, id, item.id)
      .catch(showError)
      .finally(() => setAsked(false));
  };
  // While another one is to go on, the message is for that one.
  const canGo = tab && !tab.switchTo && !item.joins && canJoin(tab.provider, item.text);
  // The others cannot give back what they have got.
  const canReturn = tab && (tab.switchTo || aboutAgent(tab.provider).takesDuringWork);
  return (
    <span className="question__queued">
      <span>{item.joins ? t().chat.queuedNext : t().chat.queued}</span>
      {canGo && (
        <button type="button" className="question__now" disabled={isAsked} onClick={() => ask("chatSendNow", tab.id)}>
          {t().chat.sendNow}
        </button>
      )}
      {canReturn && (
        <button
          type="button"
          className="question__now"
          disabled={isAsked}
          onClick={() => ask("chatTakeBack", tab.id).then(onBack)}
        >
          {t().chat.change}
        </button>
      )}
    </span>
  );
}
