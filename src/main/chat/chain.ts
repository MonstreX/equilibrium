import { aboutAgent } from "@shared/agents";
import { isQueued } from "@shared/chat";
import { type ChatPart, lastKnowing, type SessionWorker } from "@shared/session-choice";
import { SAVED_TASKS } from "@shared/tasks";
import { t } from "@shared/texts";
import { isChatName } from "@shared/texts/names";
import type { ChatItem, ChatTab, ProviderId } from "@shared/types";
import type { Loaded } from "./past";

type AgentItem = Extract<ChatItem, { type: "agent" }>;

/** So many items are enough to begin with; a part may hold only a few. */
const ENOUGH = 200;

/** A chat of one agent only. */
export const ALONE: Partial<ChatTab> = { before: undefined, mark: undefined, first: undefined, due: undefined };

/** The part of the chat that goes on. */
export function partOf(tab: ChatTab): ChatPart {
  const { provider, sessionId, accountId, model, effort, permissionMode, mark, first, due } = tab;
  return { provider, sessionId, accountId, model, effort, permissionMode, mark, first, due };
}

/** From the first one to the one that goes on. */
export const partsOf = (tab: ChatTab): ChatPart[] => [...(tab.before ?? []), partOf(tab)];

/** `index`: the place of the part in the chat. */
export const dividerOf = (index: number, { provider }: ChatPart, account?: string): AgentItem => ({
  ...{ id: `part:${index}`, type: "agent", provider },
  ...(account ? { account } : {}),
});

/** Whether the part begins with this item in the file of its agent. */
const isStart = ({ mark, first }: Pick<ChatPart, "mark" | "first">, item: ChatItem): boolean =>
  item.type === "user" && [item.id === first, mark !== undefined && item.mark === mark].includes(true);

/** Some messages stay in a conversation when it is compacted, so both pieces have them. */
function joined(before: ChatItem[], items: ChatItem[]): ChatItem[] {
  const known = new Set(items.map(({ id }) => id));
  return [...before.filter(({ id }) => !known.has(id)), ...items];
}

/** `isWhole`: the part has begun there, and the next piece belongs to an older part. */
type Piece = Omit<Loaded, "earlier"> & { isWhole: boolean };

/** One conversation, read from its end back to its beginning. It may have several parts of the chat in it. */
class Reader {
  private rest: ChatItem[] = [];
  private earlier: Loaded["earlier"];
  /** Why nothing of it can be shown. */
  private hidden: string | undefined;

  constructor(private load: (() => Promise<Loaded | null>) | undefined) {}

  /**
   * What is left of it back to the start of `part`, or without one all of it.
   */
  async back(part?: ChatPart): Promise<Piece> {
    const isUnsure = part && (part.due !== undefined || part.first !== undefined);
    if (isUnsure && !(await this.has(part))) return { items: [], isWhole: true, problem: this.hidden };
    const read = this.load ?? this.earlier;
    const loaded = this.rest.length === 0 && read ? await read() : undefined;
    if (loaded) this.earlier = loaded.earlier;
    this.load = undefined;
    const items = loaded?.items ?? this.rest;
    const from = part ? items.findIndex((item) => isStart(part, item)) : -1;
    this.rest = items.slice(0, Math.max(0, from));
    if (loaded?.items.length === 0) this.hidden = loaded.problem;
    const { summary, problem = this.hidden, hasGap } = loaded ?? {};
    return {
      ...{ summary, problem, hasGap },
      items: items.slice(Math.max(0, from)),
      isWhole: from >= 0 || !this.earlier,
    };
  }

  /** Whether the beginning of the part has come to the agent at all. Older pieces are read until it is found. */
  private async has(part: ChatPart): Promise<boolean> {
    // A command before the message with the mark may stand in an older piece than that.
    const isWanted = (item: ChatItem) => (part.first ? item.id === part.first : isStart(part, item));
    let read: Loaded | null = this.load ? await this.load() : { items: this.rest, earlier: this.earlier };
    this.rest = [];
    while (read?.earlier && !read.items.some(isWanted)) {
      const { items, earlier } = read;
      const before = await earlier();
      read = { ...read, items: joined(before.items, items), earlier: before.earlier };
    }
    const known = read;
    if (known?.items.length === 0) this.hidden = known.problem;
    this.load = async () => known;
    return known?.items.some((item) => isStart(part, item)) ?? false;
  }
}

const isSame = (one: ChatPart, other: ChatPart): boolean =>
  one.provider === other.provider && one.sessionId === other.sessionId;

/**
 * The conversations of several agents as one. Older parts are read only when somebody wants to see them, and one that
 * cannot be read any more leaves a note in its place.
 */
export async function loadParts(
  parts: ChatPart[],
  load: (part: ChatPart) => Promise<Loaded | null>,
  nameOf: (accountId: string | undefined) => string | undefined,
): Promise<Loaded> {
  const readers = new Map<string, Reader>();
  const newest = parts[parts.length - 1];
  const readerOf = (part: ChatPart) => {
    const key = `${part.provider} ${part.sessionId}`;
    const read = async () => {
      const loaded = await load(part);
      if (!loaded && !isSame(part, newest)) throw new Error(t().conversation.gone);
      const problem = loaded?.isOver ? t().agents.cannotKeep(aboutAgent(part.provider).name) : loaded?.problem;
      return loaded && { ...loaded, problem };
    };
    const reader = readers.get(key) ?? new Reader(read);
    readers.set(key, reader);
    return reader;
  };
  const back = async (index: number): Promise<Piece> => {
    const part = parts[index];
    const isFirst = !parts.slice(0, index).some((one) => isSame(one, part));
    // Without a beginning its agent has been here before and has not got anything new yet.
    const isUnused = !isFirst && !part.mark && !part.first;
    if (!part.sessionId || isUnused) return { items: [], isWhole: true };
    try {
      const read = await readerOf(part).back(isFirst ? undefined : part);
      // The present agent tells itself what is missing when it goes on.
      return part === newest && read.items.length > 0 ? read : explained(read, index, part);
    } catch (error) {
      if (index === parts.length - 1) throw error;
      return { items: [note(index, part, (error as Error).message)], isWhole: true };
    }
  };
  const piece = async (index: number): Promise<Loaded> => {
    const part = parts[index];
    const { isWhole, ...read } = await back(index);
    // The list of tasks stands at the end of a saved conversation, and only the last one ends where the chat does.
    const items = read.items.filter(({ id }) => id !== SAVED_TASKS || part === newest);
    const divider = isWhole && index > 0 ? [dividerOf(index, part, nameOf(part.accountId))] : [];
    const next = isWhole ? index - 1 : index;
    return {
      ...{ ...read, items: [...divider, ...items] },
      // No summary of this part speaks of the parts before.
      hasGap: read.hasGap || (isWhole && index > 0),
      ...(next >= 0 ? { earlier: () => piece(next) } : {}),
    };
  };
  return enough(await piece(parts.length - 1));
}

/** The number of the note in the place of a part that cannot be shown. */
export const lostId = (index: number): string => `lost:${index}`;

/** Whether a note says that a part, or its end, could not be read. */
export const isLost = ({ id, type }: ChatItem): boolean => type === "notice" && /^(lost|partly):/.test(id);

const note = (index: number, { provider }: ChatPart, reason: string): ChatItem => ({
  ...{ id: lostId(index), type: "notice", level: "error" },
  text: t().conversation.partLost(aboutAgent(provider).name, reason),
});

/** Says why there is nothing of a part, or that something may be missing at its end. */
function explained(read: Piece, index: number, part: ChatPart): Piece {
  const { items, problem } = read;
  if (!problem) return read;
  if (items.length === 0) return { ...read, items: [note(index, part, problem)] };
  return { ...read, items: [...items, { id: `partly:${index}`, type: "notice", level: "info", text: problem }] };
}

/** A part may be short, or have nothing in it yet. */
async function enough(loaded: Loaded): Promise<Loaded> {
  let all = loaded;
  while (all.items.length < ENOUGH && all.earlier) {
    const before = await all.earlier();
    const items = joined(before.items, all.items);
    all = { ...before, items, summary: all.summary ?? before.summary, problem: all.problem ?? before.problem };
  }
  return all;
}

/** Goes through what an agent tells again when it goes on: whether it belongs to the present part or to an older one. */
export function presentPart(tab: ChatTab): (item: ChatItem) => boolean {
  const { before, sessionId } = tab;
  let isHere = !before?.some((part) => part.sessionId !== undefined && part.sessionId === sessionId);
  return (item) => {
    isHere ||= isStart(tab, item);
    return isHere;
  };
}

/** What the agent that goes on now has not seen: all of it, or what was said since its own last part. */
export function missedBy(tab: ChatTab, items: ChatItem[]): { items: ChatItem[]; isAll: boolean } {
  const before = tab.before ?? [];
  const last = lastKnowing(before, tab.provider, tab.sessionId);
  const end = items.findIndex(({ id }) => id === `part:${before.length}`);
  const start = last < 0 ? -1 : items.findIndex(({ id }) => id === `part:${last + 1}`);
  return { items: items.slice(start + 1, end < 0 ? items.length : end), isAll: start < 0 };
}

/** The agent of this tab has got nothing yet, so its part can go away without a trace. */
export const isUnused = (tab: ChatTab): boolean => tab.due === "unused";

/** Without a part that nobody has used. */
export function usedParts(tab: ChatTab): ChatPart[] {
  const parts = partsOf(tab);
  return isUnused(tab) ? parts.slice(0, -1) : parts;
}

/** Up to the last one that can be found again; an agent may have failed before it had a conversation. */
export function savedParts(tab: ChatTab): ChatPart[] {
  const parts = usedParts(tab);
  return parts.slice(0, parts.findLastIndex(({ sessionId }) => sessionId !== undefined) + 1);
}

/** The conversation an agent goes on with when it comes back. */
export const knownPart = (tab: ChatTab, wanted: ProviderId): ChatPart | undefined =>
  usedParts(tab).findLast(({ provider }) => provider === wanted);

/**
 * Another agent takes the chat over. `fresh`: what a new conversation of it begins with. The one that was here before
 * gets its own conversation again.
 */
export function goOnWith(tab: ChatTab, to: SessionWorker, fresh: Partial<ChatPart> = {}): void {
  const parts = usedParts(tab);
  const last = parts.at(-1);
  // The user has thought better of it: its part has not ended at all.
  const isBack = isUnused(tab) && last?.provider === to.provider;
  const known = knownPart(tab, to.provider);
  const { sessionId, model, effort, permissionMode } = known ?? { sessionId: undefined, ...fresh };
  const before = isBack ? parts.slice(0, -1) : parts;
  Object.assign(tab, {
    ...{ ...to, accountId: to.accountId, sessionId, model, effort, permissionMode },
    ...{ before: before.length > 0 ? before : undefined, context: undefined, otherAccountId: undefined },
    ...(isBack
      ? { mark: last?.mark, first: last?.first, due: last?.due }
      : { mark: undefined, first: undefined, due: parts.length > 0 ? "unused" : undefined }),
  });
}

/** The conversation the agent was to go on with is gone. It begins a new one, and knows nothing of the chat. */
export function beginAgain(tab: ChatTab): void {
  const before = usedParts(tab);
  Object.assign(tab, { ...ALONE, sessionId: undefined, ...(before.length > 0 ? { before, due: "unused" } : {}) });
}

/** Nothing was said yet, so the chat simply is one with the other agent. */
export function beginWith(tab: ChatTab, to: ChatPart, name: string, nameNow: string): void {
  const title = tab.renamed || !isChatName(tab.title, name) ? tab.title : t().agents.chatWith(nameNow);
  Object.assign(tab, {
    ...{ accountId: undefined, model: undefined, effort: undefined, ...to },
    ...{ sessionId: undefined, title, context: undefined, otherAccountId: undefined },
  });
}

/** The line that names who goes on stands at the end of what was said, and that of an unused part is gone. */
export function withDivider(tab: ChatTab, items: ChatItem[], account: string | undefined): ChatItem[] {
  const index = tab.before?.length ?? 0;
  const isNew = isUnused(tab) && index > 0;
  const isOver = ({ id }: ChatItem) => id.startsWith("part:") && Number(id.slice(5)) >= index + (isNew ? 0 : 1);
  const said = items.filter((item) => !isQueued(item) && !isOver(item));
  const divider = isNew ? [{ ...dividerOf(index, partOf(tab), account), at: Date.now() }] : [];
  return [...said, ...divider, ...items.filter(isQueued)];
}

/** An agent may make a copy of its conversation with a new number, which has its older parts in it as well. */
export function renumber(tab: ChatTab, sessionId: string): void {
  const { provider, sessionId: old } = tab;
  for (const part of tab.before ?? [])
    if (old !== undefined && part.provider === provider && part.sessionId === old) part.sessionId = sessionId;
  tab.sessionId = sessionId;
}
