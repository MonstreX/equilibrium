import type { SavedSession, SessionRef } from "@shared/api";
import type { ChatPart } from "@shared/session-choice";
import type { AppState } from "@shared/types";

type Known = Pick<AppState, "chains" | "tabs">;

/** What another agent has done before in the same chat. */
export interface OlderPart extends SessionRef {
  listed?: SavedSession;
}

type Part = Pick<ChatPart, "provider" | "sessionId">;

/** The parts before the last one of each chat with several agents, of open and of closed ones. */
function olderParts({ chains, tabs }: Known): Map<string, Part[]> {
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
  const older = olderParts(app);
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
  return { shown: sessions.filter(({ sessionId }) => !hidden.has(sessionId)), olderOf };
}
