import { serverWith } from "@shared/accounts";
import type { SavedSession, SessionRef } from "@shared/api";
import { serverOf } from "@shared/env";
import type { ChatPart } from "@shared/session-choice";
import type { AppState } from "@shared/types";

type Known = Pick<AppState, "chains" | "tabs" | "projects">;

/** What another agent has done before in the same chat. */
export interface OlderPart extends SessionRef {
  listed?: SavedSession;
}

type Part = Pick<ChatPart, "provider" | "sessionId">;

/** The parts before the last one of each chat with several agents, of open and of closed ones on one computer. */
function olderParts(app: Known, server: string | null): Map<string, Part[]> {
  const chains = app.chains.filter((one) => (one.server ?? null) === server);
  const tabs = app.tabs.filter((tab) => serverWith(app, tab) === server);
  const known = new Map(chains.map(({ sessionId, before }) => [sessionId, before]));
  const open: [string, ChatPart[]][] = [];
  for (const tab of tabs) {
    if (tab.kind !== "chat" || !tab.before) continue;
    // An agent that was only chosen has no conversation yet.
    const isUnused = tab.due === "unused";
    const last = isUnused ? tab.before.at(-1)?.sessionId : tab.sessionId;
    if (last) open.push([last, isUnused ? tab.before.slice(0, -1) : tab.before]);
  }
  // What was kept of a chat before it has gone on in its tab is no longer true.
  for (const [, before] of open) for (const { sessionId = "" } of before) known.delete(sessionId);
  for (const [last, before] of open) known.set(last, before);
  // An agent that has come back goes on with its own conversation.
  const others = (last: string, before: ChatPart[]) => {
    const ids = before.map(({ sessionId }) => sessionId);
    return before.filter(({ sessionId }, index) => sessionId && sessionId !== last && ids.indexOf(sessionId) === index);
  };
  return new Map([...known].map(([last, before]) => [last, others(last, before)]));
}

/** A chat with several agents is one entry, that of its last part. Without that one the others stand for themselves. */
export function folded(app: Known, sessions: SavedSession[]) {
  const servers = new Set(sessions.map(({ env }) => serverOf(env)));
  const parts = new Map(
    [...servers].map((server) => [
      server,
      foldedOn(
        olderParts(app, server),
        sessions.filter(({ env }) => serverOf(env) === server),
      ),
    ]),
  );
  return {
    shown: sessions.filter((one) => !parts.get(serverOf(one.env))?.hidden.has(one.sessionId)),
    olderOf: (one: SavedSession): OlderPart[] => parts.get(serverOf(one.env))?.olderOf(one) ?? [],
  };
}

/** The same for one computer: on another one the same id is another conversation. */
function foldedOn(older: Map<string, Part[]>, sessions: SavedSession[]) {
  const listed = new Set(sessions.map(({ sessionId }) => sessionId));
  const hidden = new Set(
    [...older].flatMap(([last, ids]) => (listed.has(last) ? ids.map(({ sessionId }) => sessionId) : [])),
  );
  /** Also those that this list does not have: it may be of one agent only. */
  const olderOf = ({ sessionId, env }: SavedSession): OlderPart[] =>
    (older.get(sessionId) ?? []).map((part) => {
      const listed = sessions.find((one) => one.sessionId === part.sessionId);
      return { env, provider: part.provider, sessionId: part.sessionId ?? "", listed };
    });
  return { hidden, olderOf };
}
