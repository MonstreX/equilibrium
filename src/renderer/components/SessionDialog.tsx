import { t } from "@shared/texts";
import type { AppState } from "@shared/types";
import { useEffect, useRef } from "react";
import { isOnServer } from "../machines";
import { closeSession, type SessionPage, type SessionWindow, useView } from "../state";
import { Conversations } from "./Conversations";
import { Modal } from "./Dialogs";
import { HandOver } from "./HandOver";
import { NewSession } from "./NewSession";
import { isAgentTab, TabSession } from "./TabSession";

const PAGES: SessionPage[] = ["continue", "new"];

function Pages({ session }: { session: SessionWindow }) {
  return (
    <div className="session__pages">
      {PAGES.map((page) => (
        <button
          key={page}
          type="button"
          className="side-panel__view"
          aria-pressed={session.page === page}
          onClick={() => useView.setState({ session: { ...session, page } })}
        >
          {t().session.pages[page]}
        </button>
      ))}
    </div>
  );
}

function titleOf({ handOver, tabId }: SessionWindow): string {
  if (handOver) return t().handOver.title;
  return tabId ? t().session.ofTab : t().session.title;
}

function Session({ app, session }: { app: AppState; session: SessionWindow }) {
  const { page, handOver, tabId, ...wanted } = session;
  const tab = app.tabs.find(({ id }) => id === tabId);
  // The conversations of a server cannot be looked for yet (ADR-0015), and those of this computer are others.
  const hasPast = wanted.projectId === undefined || !isOnServer(wanted.projectId);
  const content = useRef<HTMLDivElement>(null);
  const isList = handOver === undefined;
  // Every page begins with its first field, also when the user comes back; that of handing over does it itself.
  // The page alone decides, so the focus stays where it is while the user works on one.
  const shown = isList ? page : undefined;
  useEffect(() => {
    if (shown) content.current?.querySelector<HTMLElement>(`[data-page="${shown}"] [data-first-focus]`)?.focus();
  }, [shown]);
  return (
    <Modal title={titleOf(session)} look="list" onClose={closeSession}>
      {/* A chat that wants another conversation has no use for a new one. */}
      {!handOver && !session.from && !tabId && <Pages session={session} />}
      {/* The list waits as it is while one of its conversations is handed over. */}
      <div ref={content} hidden={!isList}>
        <div data-page={page}>
          {tabId && (isAgentTab(tab) ? <TabSession {...{ app, tab }} onClose={closeSession} /> : t().session.tabGone)}
          {!tabId && page === "new" && <NewSession app={app} projectId={session.projectId} onClose={closeSession} />}
          {!tabId &&
            page === "continue" &&
            (hasPast ? <Conversations app={app} {...wanted} /> : <p className="remark">{t().machines.notThere}</p>)}
        </div>
      </div>
      {handOver && (
        <HandOver
          key={handOver.past.sessionId}
          {...{ app, ...handOver }}
          onBack={() => useView.setState({ session: { ...session, handOver: undefined } })}
        />
      )}
    </Modal>
  );
}

/** Where every session with an agent begins or goes on: who works, under which account, in a chat or in a terminal. */
export function SessionDialog() {
  const session = useView((view) => view.session);
  const app = useView((view) => view.app);
  return session && app ? <Session app={app} session={session} /> : null;
}
