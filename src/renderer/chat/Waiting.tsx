import { isQueued } from "@shared/chat";
import { t } from "@shared/texts";
import type { ChatTab } from "@shared/types";
import { useShallow } from "zustand/react/shallow";
import { Loader } from "../components/Loader";
import { useSettings } from "../state";
import { Queued, type QueuedItem } from "./Queued";
import { type Draft, useChats } from "./store";

const NONE: QueuedItem[] = [];

/**
 * The messages the agent has not taken yet, unless they stand in the conversation. The only one stands in the field itself
 * as long as the user writes nothing else there.
 */
export function useWaiting(tabId: string, { text, images }: Draft): { waiting: QueuedItem[]; inField?: QueuedItem } {
  const place = useSettings().chatWaiting;
  const waiting = useChats(
    useShallow((view) => (place === "feed" ? NONE : (view.chats[tabId]?.items.filter(isQueued) ?? NONE))),
  );
  const [first] = waiting;
  const fits = waiting.length === 1 && !first.images?.length && text === "" && images.length === 0;
  return { waiting, inField: place === "field" && fits ? first : undefined };
}

interface Props {
  tab: ChatTab;
  waiting: QueuedItem[];
  /** Its words can be read in the field. */
  inField?: QueuedItem;
  /** The user takes a message back to change it. */
  onBack(): void;
}

export function Waiting({ tab, waiting, inField, onBack }: Props) {
  if (waiting.length === 0) return null;
  return (
    <ul className={`waiting${inField ? " waiting--in-field" : ""}`} aria-label={t().chat.waiting}>
      {waiting.map((item) => (
        <li key={item.id} className="waiting__item">
          <span className="waiting__sign">
            <Loader />
          </span>
          {item !== inField && (
            <span className="waiting__text" title={item.text}>
              {item.text.trim() || t().chat.attachment}
            </span>
          )}
          <Queued item={item} tab={tab} onBack={onBack} />
        </li>
      ))}
    </ul>
  );
}
