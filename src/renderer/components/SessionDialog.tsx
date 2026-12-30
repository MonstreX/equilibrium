import { t } from "@shared/texts";
import type { AppState } from "@shared/types";
import { useEffect, useRef } from "react";
import { closeSession, type SessionPage, type SessionWindow, useView } from "../state";
import { Conversations } from "./Conversations";
import { Modal } from "./Dialogs";
import { HandOver } from "./HandOver";
import { NewSession } from "./NewSession";

const PAGES: SessionPage[] = ["new", "continue"];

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

function Session({ app, session }: { app: AppState; session: SessionWindow }) {
  const { page, handOver, ...wanted } = session;
  const content = useRef<HTMLDivElement>(null);
  const isList = handOver === undefined;
  // Every page begins with its first field, also when the user comes back; that of handing over does it itself.
  // The page alone decides, so the focus stays where it is while the user works on one.
  const shown = isList ? page : undefined;
  useEffect(() => {
    if (shown) content.current?.querySelector<HTMLElement>(`[data-page="${shown}"] [data-first-focus]`)?.focus();
  }, [shown]);
  return (
    <Modal title={handOver ? t().handOver.title : t().session.title} look="list" onClose={closeSession}>
      {/* A chat that wants another conversation has no use for a new one. */}
      {!handOver && !session.from && <Pages session={session} />}
      {/* The list waits as it is while one of its conversations is handed over. */}
      <div ref={content} hidden={!isList}>
        <div data-page={page}>
          {page === "new" && <NewSession app={app} projectId={session.projectId} onClose={closeSession} />}
          {page === "continue" && <Conversations app={app} {...wanted} />}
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
