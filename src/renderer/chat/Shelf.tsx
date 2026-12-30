import { t } from "@shared/texts";
import { IconButton } from "../components/IconButton";
import { bridge, send, showError, useView } from "../state";
import { draftOf, saveDrafts, setDraft } from "./store";

function shelfNow(tabId: string): string {
  const tab = useView.getState().app?.tabs.find(({ id }) => id === tabId);
  return (tab?.kind === "chat" && tab.shelf) || "";
}

const running = new Map<string, Promise<void>>();

/**
 * The text in the field and the one put aside change places; either may be missing. A second call before the end of the
 * first one joins it: in between a text is in both places, and an exchange would lose it.
 */
export function exchangeShelf(tabId: string): Promise<void> {
  const now = running.get(tabId) ?? exchange(tabId).finally(() => running.delete(tabId));
  running.set(tabId, now);
  return now;
}

async function exchange(tabId: string): Promise<void> {
  const { text } = draftOf(tabId);
  const shelf = shelfNow(tabId);
  const kept = text.trim() ? text : "";
  if (!kept && !shelf) return;
  // Each text is saved in its new place before it leaves the old one.
  if (kept) await bridge.invoke("chatShelf", tabId, kept);
  // The user may have gone on typing meanwhile: then nothing in the field is touched.
  if (draftOf(tabId).text !== text) {
    if (kept) await bridge.invoke("chatShelf", tabId, shelf);
    return;
  }
  setDraft(tabId, { text: shelf });
  saveDrafts();
  if (!kept) await bridge.invoke("chatShelf", tabId, "");
}

export function ShelfButton({ tabId, isEmpty, shelf }: { tabId: string; isEmpty: boolean; shelf?: string }) {
  const { putAside, takeBack, exchange: changePlaces } = t().chat;
  const both = shelf ? changePlaces : putAside;
  return (
    <IconButton
      icon="archive"
      label={isEmpty && shelf ? takeBack : both}
      title={`${isEmpty && shelf ? takeBack : both} (Ctrl+S)`}
      disabled={isEmpty && !shelf}
      onClick={() => exchangeShelf(tabId).catch(showError)}
    />
  );
}

/** Above the field, as long as a text is put aside. */
export function Shelf({ tabId, shelf }: { tabId: string; shelf?: string }) {
  if (!shelf) return null;
  return (
    <section className="composer__shelf" aria-label={t().chat.shelf}>
      <span className="composer__shelved" title={shelf}>{`${t().chat.shelf}: ${shelf.trim()}`}</span>
      <button type="button" className="button" onClick={() => exchangeShelf(tabId).catch(showError)}>
        {t().chat.takeBack}
      </button>
      <IconButton icon="trash" label={t().chat.dropShelf} onClick={() => send("chatShelf", tabId, "")} />
    </section>
  );
}
