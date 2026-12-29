import type { SavedSession, SessionRef } from "./api";

/** So many letters the search takes. */
export const LONGEST_QUERY = 1000;

/** Finds any of the words as they are, for a regular expression with the flag `u`. */
export const patternOf = (words: string[]): string =>
  words.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|");

/** What the user has done to a conversation; without a patch it was deleted. */
export interface SessionChange {
  ref: Pick<SessionRef, "sessionId" | "place">;
  patch: Partial<SavedSession> | null;
}

/** The list after a change. A name and the archive are those of all copies, but only the copy in `place` is deleted. */
export function changed<T extends SavedSession>(sessions: T[], { ref, patch }: SessionChange): T[] {
  const isMeant = ({ sessionId, place }: T) =>
    sessionId === ref.sessionId && (patch !== null || ref.place === undefined || place === ref.place);
  return patch
    ? sessions.map((one) => (isMeant(one) ? { ...one, ...patch } : one))
    : sessions.filter((one) => !isMeant(one));
}
