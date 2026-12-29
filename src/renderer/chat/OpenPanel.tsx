import type { ChatInfo, ChatTab } from "@shared/types";
import { type RefObject, useState } from "react";
import { AsidePanel } from "./AsidePanel";
import { closeAside } from "./aside";
import { InfoPanel } from "./InfoPanel";
import { type Exchange, useChats } from "./store";
import type { InfoPage } from "./suggest";

export interface PanelState {
  /** Of `/status` and `/usage`; it covers the side questions. */
  page: InfoPage | null;
  setPage(page: InfoPage | null): void;
  /** Side questions, if their panel is open. */
  talk: Exchange[] | undefined;
  isOpen: boolean;
  /** Closes the one that is seen; the user goes on in the text field. */
  close(): void;
}

/** What stands over the text field of a chat. */
export function usePanel(tabId: string, field: RefObject<HTMLTextAreaElement | null>): PanelState {
  const [page, setPage] = useState<InfoPage | null>(null);
  const talk = useChats((view) => view.asides[tabId]);
  const close = () => {
    if (page) setPage(null);
    else closeAside(tabId);
    field.current?.focus();
  };
  return { page, setPage, talk, isOpen: page !== null || talk !== undefined, close };
}

interface Props {
  tab: ChatTab;
  info: ChatInfo;
  panel: PanelState;
  /** The search in the conversation is open. */
  searching: boolean;
}

export function OpenPanel({ tab, info, panel: { page, setPage, talk, close }, searching }: Props) {
  if (page) return <InfoPanel {...{ tab, info, page, searching }} onPage={setPage} onClose={close} />;
  return talk ? <AsidePanel {...{ talk, searching }} projectId={tab.projectId} onClose={close} /> : null;
}
