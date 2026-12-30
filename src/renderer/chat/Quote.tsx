import { t } from "@shared/texts";
import { type CSSProperties, type RefObject, useEffect, useState } from "react";
import { Icon } from "../icons/Icon";
import { draftOf, setDraft } from "./store";

/** The lines as Markdown quotes them, after what is in the field already. The answer to it begins below. */
export function withQuote(draft: string, quoted: string): string {
  const lines = quoted.trim().split(/\r?\n/);
  const before = draft.trimEnd();
  return `${before ? `${before}\n\n` : ""}${lines.map((line) => `> ${line}`.trimEnd()).join("\n")}\n\n`;
}

/** The end of what is selected in the conversation, in the window. */
function placeIn(list: HTMLElement | null): { left: number; top: number } | null {
  const selection = window.getSelection();
  if (!list || !selection || selection.isCollapsed || !selection.toString().trim()) return null;
  const range = selection.getRangeAt(0);
  if (!list.contains(range.commonAncestorContainer)) return null;
  const last = [...range.getClientRects()].at(-1);
  const view = list.getBoundingClientRect();
  // It has been scrolled out of sight.
  if (!last || last.bottom < view.top || last.bottom > view.bottom) return null;
  return { left: last.right, top: last.bottom };
}

interface Props {
  tabId: string;
  /** The conversation. */
  list: RefObject<HTMLDivElement | null>;
}

/** Beside a selected part of the conversation: takes it into the input field. */
export function Quote({ tabId, list }: Props) {
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    const element = list.current;
    const look = () => setPlace(placeIn(element));
    // The browser changes the selection after this event. While the mouse is drawing it, nothing may be in its way.
    const released = () => setTimeout(look);
    const changed = () => {
      if (window.getSelection()?.isCollapsed) setPlace(null);
    };
    window.addEventListener("mouseup", released);
    document.addEventListener("selectionchange", changed);
    element?.addEventListener("scroll", look);
    return () => {
      window.removeEventListener("mouseup", released);
      document.removeEventListener("selectionchange", changed);
      element?.removeEventListener("scroll", look);
    };
  }, [list]);
  if (!place) return null;
  const quote = () => {
    const selection = window.getSelection();
    setDraft(tabId, { text: withQuote(draftOf(tabId).text, selection?.toString() ?? "") });
    selection?.removeAllRanges();
    const field = list.current?.closest(".chat")?.querySelector<HTMLTextAreaElement>(".composer__text");
    // Once the new text is in the field.
    setTimeout(() => {
      field?.focus();
      field?.setSelectionRange(field.value.length, field.value.length);
      field?.scrollTo({ top: field.scrollHeight });
    });
  };
  return (
    <button
      type="button"
      className="button chat__quote"
      style={{ "--left": `${place.left}px`, insetBlockStart: place.top } as CSSProperties}
      // The selection must stay until it is taken.
      onMouseDown={(event) => event.preventDefault()}
      onClick={quote}
    >
      <Icon name="quote" />
      {t().chat.quote}
    </button>
  );
}
