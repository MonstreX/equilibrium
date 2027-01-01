import { t } from "@shared/texts";
import type { ChatTab } from "@shared/types";
import { useState } from "react";
import { showError } from "../state";
import { sendToAgent } from "./store";

/** After such a move one click is enough: the work goes on where the limit has stopped it. */
export function GoOn({ tab }: { tab: ChatTab }) {
  // The message comes back from the core a moment later. A second click must not send it again.
  const [isSent, setSent] = useState(false);
  const goOn = () => {
    setSent(true);
    sendToAgent(tab.id, { text: t().chat.goOnText, images: [] }).catch((error) => {
      setSent(false);
      showError(error);
    });
  };
  return (
    <section className="ask" aria-label={t().chat.goOnTitle}>
      <h3 className="ask__title">{t().chat.goOnTitle}</h3>
      <div className="ask__buttons">
        <button type="button" className="button button--main" disabled={isSent} onClick={goOn}>
          {t().chat.goOn}
        </button>
      </div>
    </section>
  );
}
