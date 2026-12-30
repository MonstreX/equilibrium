import { stat } from "node:fs/promises";
import { t } from "@shared/texts";
import type { EnvId, SideAnswer } from "@shared/types";
import type { KeptSession, Search, SessionKeeper } from "../../chat/agent";
import { withoutHistory } from "../../chat/earlier";
import type { SavedStart, Tell } from "../../chat/saved";
import { hostPath } from "../../env/paths";
import { askThread } from "./aside";
import {
  askCodex,
  type CodexServer,
  type CodexThread,
  hasThreads,
  isInArchive,
  isMissing,
  listThreads,
} from "./server";

const isNoFile = ({ code }: NodeJS.ErrnoException): boolean => code === "ENOENT" || code === "ENOTDIR";

/** Codex packs the files of older conversations, and may name such a one as it was before. */
async function fileAt(path: string, updatedAt: number): Promise<KeptSession["file"]> {
  for (const one of [path, `${path}.zst`]) {
    try {
      const { size, mtimeMs } = await stat(one);
      return { path: one, size, changed: mtimeMs };
    } catch (error) {
      // Whoever reads it later meets the same failure and can tell of it.
      if (!isNoFile(error as NodeJS.ErrnoException)) return { path: one, size: 0, changed: updatedAt };
    }
  }
  return undefined;
}

async function describe(env: EnvId, thread: CodexThread, isArchived: boolean): Promise<KeptSession> {
  const { id, preview, name, cwd, createdAt, updatedAt, model, gitInfo, path } = thread;
  const title = withoutHistory(name || preview)
    .trim()
    .split("\n")[0]
    .slice(0, 200);
  const file = path ? await fileAt(hostPath(env, path), updatedAt * 1000) : undefined;
  return {
    ...{ provider: "codex", env, sessionId: id, title, folder: cwd, isArchived, size: file?.size || undefined, file },
    ...{ updatedAt: updatedAt * 1000, createdAt: createdAt * 1000 },
    ...{ model: model ?? undefined, branch: gitInfo?.branch ?? undefined },
  };
}

async function listCodex(env: EnvId, path?: string, search?: Search): Promise<KeptSession[]> {
  // Codex may be missing in a system where nobody has asked for it.
  if (path === undefined && !(await hasThreads(env))) return [];
  const { active, archived } = await listThreads(env, path, search?.signal).catch((error: Error) => {
    if (search?.signal.aborted) return { active: [], archived: [] };
    throw error;
  });
  const all = await Promise.all([
    ...active.map((thread) => describe(env, thread, false)),
    ...archived.map((thread) => describe(env, thread, true)),
  ]);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The lists of all profiles lead to the same files; the app shows that of the main one, so that one has to learn it. */
async function change(env: EnvId, work: (server: CodexServer) => Promise<unknown>): Promise<void> {
  await askCodex({ env, profile: null }, work).catch((error: Error) => {
    throw isMissing(error) ? new Error(t().conversation.gone) : error;
  });
}

const isAway = async (server: CodexServer, threadId: string): Promise<boolean> =>
  isInArchive((await server.request<{ thread: CodexThread }>("thread/read", { threadId, includeTurns: false })).thread);

const putAway = (server: CodexServer, threadId: string, archived: boolean) =>
  server.request(archived ? "thread/archive" : "thread/unarchive", { threadId });

/** Codex refuses what is already done, and who asks may know only how it was before. */
async function putAwayOnce(server: CodexServer, threadId: string, archived: boolean): Promise<void> {
  const isDone = await isAway(server, threadId).then(
    (away) => away === archived,
    // The change itself tells what is wrong.
    () => false,
  );
  if (!isDone) await putAway(server, threadId, archived);
}

export const codexSessions: SessionKeeper = {
  list: listCodex,
  rename: (env, threadId, name) => change(env, (server) => server.request("thread/name/set", { threadId, name })),
  archive: (env, threadId, archived) => change(env, (server) => putAwayOnce(server, threadId, archived)),
  remove: (env, threadId) => change(env, (server) => server.request("thread/delete", { threadId })),
};

async function isArchived(env: EnvId, threadId: string): Promise<boolean> {
  // Another profile may know it.
  return askCodex({ env, profile: null }, (server) => isAway(server, threadId)).catch(() => false);
}

/**
 * Codex copies no conversation of its archive, so that one is out of it until the answer is there. If the app ends in
 * the middle, it stays in the list.
 */
export async function askArchivedToo(
  start: SavedStart,
  question: string,
  signal: AbortSignal,
  tell: Tell,
): Promise<SideAnswer> {
  const { env, sessionId } = start;
  if (!(await isArchived(env, sessionId))) return askThread(start, question, signal);
  signal.throwIfAborted();
  await change(env, (server) => putAway(server, sessionId, false));
  try {
    return await askThread(start, question, signal);
  } finally {
    // The answer is not lost with it.
    await change(env, (server) => putAway(server, sessionId, true)).catch((error: Error) =>
      tell(t().conversation.notArchived(error.message)),
    );
  }
}
