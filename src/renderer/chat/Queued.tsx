import { canJoin } from "@shared/chat";
import { t } from "@shared/texts";
import type { ChatItem, ChatTab } from "@shared/types";
import { useState } from "react";
import { bridge, showError } from "../state";

/** Says when the agent gets a message that waits, and lets it go there before the answer has ended. */
export function Queued({ item, tab }: { item: Extract<ChatItem, { type: "user" }>; tab?: ChatTab }) {
  const [isAsked, setAsked] = useState(false);
  const sendNow = (id: string) => {
    setAsked(true);
    bridge
      .invoke("chatSendNow", id, item.id)
      .catch(showError)
      .finally(() => setAsked(false));
  };
  // While another one is to go on, the message is for that one.
  const canGo = tab && !tab.switchTo && !item.joins && canJoin(tab.provider, item.text);
  return (
    <span className="question__queued">
      {item.joins ? t().chat.queuedNext : t().chat.queued}
      {canGo && (
        <button type="button" className="question__now" disabled={isAsked} onClick={() => sendNow(tab.id)}>
          {t().chat.sendNow}
        </button>
      )}
    </span>
  );
}
