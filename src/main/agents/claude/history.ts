import { getSessionMessages, type SDKMessage, type SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { mergeItem } from "@shared/chat";
import { allTasks, isTaskStep, savedTasks } from "@shared/tasks";
import { t } from "@shared/texts";
import type { ChatItem, EnvId } from "@shared/types";
import type { Loaded } from "../../chat/past";
import { type Piece, type Reach, readEnd } from "./file";
import { ClaudeReader } from "./reader";
import { claudeFile, ifThere } from "./sessions";

/** Items of the saved messages, from the last time the conversation was compacted. */
export function readMessages(messages: SDKMessage[]): ChatItem[] {
  const reader = new ClaudeReader();
  let items: ChatItem[] = [];
  for (const message of messages) for (const item of reader.read(message, true)) items = mergeItem(items, item);
  for (const item of reader.finish()) items = mergeItem(items, item);
  return items;
}

/** Everything that was read of a file, also from before a compaction: a list of tasks goes on over it. */
function allItems(entries: SessionStoreEntry[]): ChatItem[] {
  const reader = new ClaudeReader();
  const items = new Map<string, ChatItem>();
  for (const entry of entries) {
    if (!/^(user|assistant)$/.test(entry.type) || entry.isSidechain || !entry.message) continue;
    const message = { ...entry, isSynthetic: Boolean(entry.isMeta || entry.isCompactSummary) };
    for (const item of reader.read(message as unknown as SDKMessage, true)) items.set(item.id, item);
  }
  return [...items.values()];
}

interface Kept {
  preservedMessages?: { anchorUuid?: unknown; uuids?: unknown };
  preservedSegment?: { anchorUuid?: unknown; headUuid?: unknown; tailUuid?: unknown };
}

/** Messages that stay in the conversation although it was compacted. They stand before this entry, often far away. */
function keptOver(boundary: SessionStoreEntry): unknown[] {
  const { preservedMessages, preservedSegment } = (boundary.compactMetadata ?? {}) as Kept;
  const uuids = Array.isArray(preservedMessages?.uuids) ? preservedMessages.uuids : [];
  return [...uuids, preservedSegment?.headUuid, preservedSegment?.tailUuid].filter((uuid) => uuid !== undefined);
}

/** Only the end of what was said before was compacted; the messages that were kept are the first ones. */
function keepsBeginning(boundary: SessionStoreEntry): boolean {
  const { preservedMessages, preservedSegment } = (boundary.compactMetadata ?? {}) as Kept;
  return (preservedMessages ?? preservedSegment)?.anchorUuid === boundary.uuid;
}

interface WayBack {
  /** The oldest entry on the way. */
  start?: SessionStoreEntry;
  /** It ends where the conversation begins or was compacted, not at a missing entry. */
  isWhole: boolean;
}

/** The library leaves the messages kept over a compaction out without a word if it does not get all of them. */
function wayBack(entries: SessionStoreEntry[], uuid: string | undefined): WayBack {
  const uuids = new Set<unknown>(entries.map((entry) => entry.uuid));
  const known = new Map(entries.map((entry) => [entry.uuid, entry]));
  let start: SessionStoreEntry | undefined;
  let entry = uuid === undefined ? undefined : known.get(uuid);
  while (entry) {
    start = entry;
    if (typeof entry.parentUuid !== "string") break;
    // Every step takes its entry away, so a circle has an end too.
    known.delete(entry.uuid);
    entry = known.get(entry.parentUuid);
  }
  const isWhole = entry !== undefined && (keepsBeginning(entry) || keptOver(entry).every((kept) => uuids.has(kept)));
  return { start, isWhole };
}

const isCompaction = (entry: SessionStoreEntry | undefined): entry is SessionStoreEntry =>
  entry?.subtype === "compact_boundary";

type Saved = Awaited<ReturnType<typeof getSessionMessages>>;

interface Shown extends WayBack {
  saved: Saved;
}

/**
 * What of the saved messages is shown at once. A kept beginning is not: it stands in the file before the messages that
 * were compacted, so it comes with them, in the right order.
 */
function sinceCompaction(saved: Saved, { entries, placeOf }: Piece): Shown {
  const way = wayBack(entries, saved[0]?.uuid);
  const { start } = wayBack(entries, saved.at(-1)?.uuid);
  const isLater = (placeOf(start) ?? 0) >= (placeOf(way.start) ?? 0);
  if (!start || !isCompaction(start) || !keepsBeginning(start) || !isLater) return { saved, ...way };
  const kept = keptOver(start);
  return { saved: saved.slice(saved.findLastIndex(({ uuid }) => kept.includes(uuid)) + 1), start, isWhole: true };
}

interface Marks {
  is_meta?: boolean;
  isCompactSummary?: boolean;
}

/** The words of the library or of the agent in the name of the user. */
const isSynthetic = (message: Saved[number]) => {
  const { is_meta, isCompactSummary } = message as Marks;
  return Boolean(is_meta || isCompactSummary);
};

/** The user has typed it: it is not the result of an action. */
function isTyped(one: Saved[number]): boolean {
  const { content } = (one.message ?? {}) as { content?: string | { type: string }[] };
  if (one.type !== "user" || isSynthetic(one) || !content) return false;
  return typeof content === "string" || content.every(({ type }) => type !== "tool_result");
}

/** Where the reading had to stop somewhere, the part begins with a question: an answer is not torn apart. */
function fromQuestion(shown: Shown, { entries }: Piece): Shown {
  const first = shown.saved.findIndex(isTyped);
  if (first <= 0) return shown;
  const { uuid } = shown.saved[first];
  return { saved: shown.saved.slice(first), start: entries.find((entry) => entry.uuid === uuid), isWhole: false };
}

/** Where the part of the file ends that is not shown yet; 0 if there is none. */
function endOfEarlier({ start, isWhole }: WayBack, { entries, from, placeOf }: Piece): number {
  // The user may have begun again from the first message: what was said before that is another way.
  if (isWhole && !isCompaction(start)) return 0;
  return placeOf(start ?? entries[0]) ?? from;
}

/**
 * What the agent has told itself when it compacted the conversation last. The messages it kept may have an earlier summary
 * among them, before or after the new one; only the file has them in the order they were written.
 */
function summaryOf(saved: Saved, entries: SessionStoreEntry[]): string | undefined {
  const known = new Set<unknown>(saved.map(({ uuid }) => uuid));
  const newest = entries.findLast(({ isCompactSummary, uuid }) => isCompactSummary && known.has(uuid));
  const { content } = (newest?.message ?? {}) as {
    content?: string | { text?: string }[];
  };
  const text = typeof content === "string" ? content : content?.map((part) => part.text ?? "").join("\n");
  return text?.trim() || undefined;
}

/** That the words come from the program and not from the model. What was wrong then is of no use any more. */
const errorOf = ({ isApiErrorMessage, error }: SessionStoreEntry): string | undefined =>
  isApiErrorMessage && error !== "max_output_tokens" ? "unknown" : undefined;

/** The part of a conversation that ends at `before` or with its file, back to the last compaction in it. */
export async function loadFile(file: string, sessionId: string, reach: Reach = {}): Promise<Loaded> {
  const read = async (piece: Piece): Promise<Loaded | undefined> => {
    const { entries, isLast, isWhole } = piece;
    // The library follows the branches of a conversation; only the file is found in our own way, also inside WSL.
    const saved = await getSessionMessages(sessionId, {
      sessionStore: { append: async () => undefined, load: async () => entries },
    });
    // Only what has been said since the last compaction is shown at once, and mostly that is a small part of the file.
    const since = sinceCompaction(saved, piece);
    const isCut = !isWhole && !since.isWhole;
    if (isCut && !isLast) return undefined;
    const shown = isCut ? fromQuestion(since, piece) : since;
    // The library leaves these out.
    const known = new Map(entries.map((entry) => [entry.uuid, { timestamp: entry.timestamp, error: errorOf(entry) }]));
    const items = readMessages(
      shown.saved.map(
        (message) => ({ ...message, isSynthetic: isSynthetic(message), ...known.get(message.uuid) }) as SDKMessage,
      ),
    );
    const before = endOfEarlier(shown, piece);
    const earlier = before > 0 ? () => loadEarlier(file, sessionId, { ...reach, before }, shown.start) : undefined;
    // The newest part knows the list as it is now, so the older steps would only bring back what is gone.
    if (reach.before !== undefined) return { items: items.filter((item) => !isTaskStep(item)), earlier };
    const tasks = savedTasks(allTasks(allItems(entries)));
    const summary = summaryOf(saved, entries);
    const isSummed = summary !== undefined && isCompaction(shown.start) && !keepsBeginning(shown.start);
    const hasGap = before > 0 && !isSummed;
    return { items: tasks && items.length > 0 ? [...items, tasks] : items, summary, hasGap, earlier };
  };
  return (await readEnd(file, read, reach)) ?? { items: [] };
}

/** The part before `next`, which is the first entry of the one that is already there. */
async function loadEarlier(file: string, sessionId: string, reach: Reach, next?: SessionStoreEntry): Promise<Loaded> {
  const { items, earlier } = await loadFile(file, sessionId, reach);
  if (items.length === 0 || !isCompaction(next)) return { items, earlier };
  const text = t().conversation.compacted;
  return { items: [...items, { id: `compacted:${next?.uuid}`, type: "notice", level: "info", text }], earlier };
}

/** The words of the system are in English and say nothing about the conversation. */
function clearly(loading: Promise<Loaded>): Promise<Loaded> {
  return loading.then(
    ({ earlier, ...rest }) => ({ ...rest, earlier: earlier && (() => clearly(earlier())) }),
    (error: NodeJS.ErrnoException) => {
      throw Object.assign(new Error(t().conversation.unreadable(error.message)), { code: error.code });
    },
  );
}

export async function loadClaude(
  env: EnvId,
  path: string,
  sessionId: string,
  _profiles?: unknown,
  place?: string,
): Promise<Loaded | null> {
  const file = await claudeFile(env, sessionId, path, place);
  return file === null ? null : ifThere(clearly(loadFile(file, sessionId)));
}
