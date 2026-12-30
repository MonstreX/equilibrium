import { appendFile, open, readdir, realpath, rm, stat, utimes } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { foldSessionSummary } from "@anthropic-ai/claude-agent-sdk";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import type { KeptSession, Search, SessionKeeper } from "../../chat/agent";
import { withoutHistory } from "../../chat/earlier";
import { archivedAt, isSentAfter, keptTitle, markArchived } from "./archive";
import { type Edges, searchEdges } from "./file";
import { conversationsFolder, conversationsRoot } from "./folders";

const ENDING = ".jsonl";
/** Each file is held open for a moment, and there may be thousands of them. */
const AT_ONCE = 32;

/** Only a file or a folder that is really missing means that there is nothing; other failures are told. */
export async function ifThere<T>(read: Promise<T>): Promise<T | null> {
  return read.catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
}

/** The name of the folder it lies in. */
const placeOf = (file: string): string => basename(dirname(file));

const textOr = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

/** What the edges of a file tell about its conversation, or nothing if the user has never written in it. */
function describe(sessionId: string, { entries, ending, updatedAt, size }: Edges, kept: string | undefined) {
  const { data } = foldSessionSummary(undefined, { projectKey: "", sessionId }, entries);
  if (data.isSidechain) return undefined;
  // A name at the end of the file is newer than the one that is kept beside it, and that is newer than one before.
  const named = ending.some(({ type }) => type === "custom-title") ? data.customTitle : (kept ?? data.customTitle);
  const titles = [named, data.aiTitle, data.firstPrompt, data.lastPrompt];
  if (titles.every((one) => one === undefined)) return undefined;
  const title = titles.map(textOr).find((one) => one !== undefined) ?? "";
  const models = entries.map((entry) => textOr((entry.message as { model?: unknown } | undefined)?.model));
  return {
    ...{ sessionId, title: withoutHistory(title).slice(0, 200), updatedAt, size },
    folder: textOr(data.cwd),
    branch: textOr(data.gitBranch),
    createdAt: Number(new Date(data.createdAt as string | number)) || undefined,
    // The agent signs its own notes in this way.
    model: models.findLast((model) => model && !model.startsWith("<")),
  };
}

/** The folder with everything of a conversation besides its file. */
const sideFolder = (file: string): string => file.slice(0, -ENDING.length);

interface Asked {
  env: EnvId;
  /** The one that was asked for; in all others the file itself tells where the conversation was held. */
  folder?: string;
  search?: Search;
}

async function describeFile(
  file: string,
  sessionId: string,
  { env, folder = "", search }: Asked,
): Promise<KeptSession | undefined> {
  const side = sideFolder(file);
  const [at, title, { size, mtimeMs }] = await Promise.all([archivedAt(side), keptTitle(side), stat(file)]);
  const beside = at === undefined && title === undefined ? undefined : JSON.stringify([at, title]);
  const before = search?.known(sessionId, placeOf(file));
  // A new name leaves the time of the file as it was, but not its size.
  if (before && before.beside === beside && before.size === size && before.updatedAt === mtimeMs)
    return { ...before, folder: before.folder || folder };
  const state = [size, mtimeMs, beside].join(" ");
  const found = search?.wasEmpty(file, state)
    ? undefined
    : await searchEdges(file, (edges) => {
        const known = describe(sessionId, edges, title);
        if (!known) return undefined;
        const isArchived = at !== undefined && !isSentAfter(at, edges.outer);
        const about = { folder: known.folder ?? folder, place: placeOf(file), isArchived, beside };
        const itself = { path: file, size, changed: mtimeMs };
        return { ...known, ...about, provider: "claude" as const, env, file: itself };
      });
  if (!found) search?.foundEmpty(file, state);
  return found;
}

async function describeAll(files: [string, string][], asked: Asked): Promise<KeptSession[]> {
  const found: (KeptSession | undefined)[] = [];
  const left = [...files];
  const work = async () => {
    for (let next = left.pop(); next && !asked.search?.signal.aborted; next = left.pop()) {
      const [file, sessionId] = next;
      // The agent may remove a file meanwhile.
      found.push(await describeFile(file, sessionId, asked).catch(() => undefined));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return found.filter((one) => one !== undefined).sort((a, b) => b.updatedAt - a.updatedAt);
}

async function filesIn(folder: string): Promise<[string, string][]> {
  const names = ((await ifThere(readdir(folder))) ?? []).filter((name) => name.endsWith(ENDING));
  return names.map((name) => [join(folder, name), name.slice(0, -ENDING.length)]);
}

/** All folders with conversations, each once: the user may have made a link from one to another. */
async function foldersOf(env: EnvId): Promise<string[]> {
  const root = await conversationsRoot(env);
  const found = (await ifThere(readdir(root, { withFileTypes: true }))) ?? [];
  const isLink = (one: (typeof found)[number]) => one.isSymbolicLink();
  const real = new Map(found.filter((one) => !isLink(one)).map(({ name }) => [join(root, name), join(root, name)]));
  const base = await realpath(root).catch(() => root);
  const known = new Set([...real.keys()].map((folder) => join(base, basename(folder))));
  for (const { name } of found.filter(isLink)) {
    const folder = join(root, name);
    // Windows cannot follow the links of Linux; nothing is read there.
    const target = await realpath(folder).catch(() => folder);
    if (known.has(target)) continue;
    known.add(target);
    real.set(folder, folder);
  }
  return [...real.keys()];
}

/** Those of a project, or without `path` those of all folders. */
async function listClaude(env: EnvId, path?: string, search?: Search): Promise<KeptSession[]> {
  if (path !== undefined)
    return describeAll(await filesIn(await conversationsFolder(env, path)), { env, folder: path, search });
  // One folder that cannot be read does not hide all the others.
  const files = await Promise.all((await foldersOf(env)).map((folder) => filesIn(folder).catch(() => [])));
  return describeAll(files.flat(), { env, search });
}

async function sureThere(file: string): Promise<string | null> {
  return (await ifThere(stat(file))) ? file : null;
}

/** The file of the copy that Claude Code keeps in this folder. */
async function fileIn(env: EnvId, sessionId: string, place: string): Promise<string | null> {
  return sureThere(join(await conversationsRoot(env), place, `${sessionId}${ENDING}`));
}

async function ownFile(env: EnvId, sessionId: string, path: string): Promise<string | null> {
  return sureThere(join(await conversationsFolder(env, path), `${sessionId}${ENDING}`));
}

/** All copies, the newest first: the user may have moved a project together with its conversations. */
async function copiesOf(env: EnvId, sessionId: string): Promise<string[]> {
  const look = async (folder: string) => {
    const file = join(folder, `${sessionId}${ENDING}`);
    const stats = await stat(file).catch(() => null);
    return stats && { file, updatedAt: stats.mtimeMs };
  };
  const found = (await Promise.all((await foldersOf(env)).map(look))).filter((one) => one !== null);
  return found.sort((a, b) => b.updatedAt - a.updatedAt).map(({ file }) => file);
}

/**
 * The file of a conversation: the copy in `place`, or else that in the folder of the project, or the newest one if the
 * project has moved.
 */
export async function claudeFile(env: EnvId, sessionId: string, path?: string, place?: string): Promise<string | null> {
  if (place !== undefined) return fileIn(env, sessionId, place);
  const own = path && (await ownFile(env, sessionId, path));
  return own || ((await copiesOf(env, sessionId))[0] ?? null);
}

/** Every entry is a line of its own, but the agent may have been ended in the middle of the last one. */
async function appendEntry(file: string, entry: object): Promise<void> {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const { buffer } = await handle.read(Buffer.alloc(1), 0, 1, Math.max(0, size - 1));
    const isWhole = size === 0 || buffer.toString() === "\n";
    await appendFile(file, `${isWhole ? "" : "\n"}${JSON.stringify(entry)}\n`);
  } finally {
    await handle.close();
  }
}

/** Changes something in every copy. */
async function inCopies(env: EnvId, sessionId: string, change: (file: string) => Promise<void>): Promise<void> {
  const files = await copiesOf(env, sessionId);
  if (files.length === 0) throw new Error(t().conversation.gone);
  await Promise.all(files.map(change));
}

/** Does the same to the files as Claude Code itself, whose library works only with those of Windows. */
export const claudeSessions: SessionKeeper = {
  list: listClaude,
  rename: (env, sessionId, title) =>
    inCopies(env, sessionId, async (file) => {
      const { atime, mtime } = await stat(file);
      await appendEntry(file, { type: "custom-title", customTitle: title, sessionId });
      // Nothing has been said in it, so it keeps its place in the list.
      await utimes(file, atime, mtime);
    }),
  archive: (env, sessionId, archived) =>
    inCopies(env, sessionId, async (file) => {
      const isMarked = (await archivedAt(sideFolder(file))) !== undefined;
      if (archived || isMarked) await markArchived(sideFolder(file), archived);
    }),
  remove: async (env, sessionId, place) => {
    const file = await claudeFile(env, sessionId, undefined, place);
    if (!file) throw new Error(t().conversation.gone);
    await rm(file);
    await rm(sideFolder(file), { recursive: true, force: true });
  },
  check: async (env, sessionId, place, path) => {
    const own = await ownFile(env, sessionId, path);
    // Claude Code takes one from another folder only if there is no doubt which one.
    const files = own ? [own] : await copiesOf(env, sessionId);
    if (files.length === 0) throw new Error(t().conversation.gone);
    const wanted = place ?? placeOf(files[0]);
    if (files.length > 1 || placeOf(files[0]) !== wanted) throw new Error(t().conversation.otherCopy(wanted));
  },
};
