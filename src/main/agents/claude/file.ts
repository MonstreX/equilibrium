import { open } from "node:fs/promises";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { t } from "@shared/texts";

/** Enough for the first question at the start of a file and for the title at its end. */
const EDGE = 128 * 1024;
/** Claude Code looks no further for some things. */
const OUTER = 64 * 1024;
/** A message with pictures is one line and may be longer than that. */
const LONG_EDGE = 32 * 1024 * 1024;
/** Nearly always holds everything since the last time a conversation was compacted. */
const END = 8 * 1024 * 1024;
/** Claude keeps everything in the file, so one of months may have a gigabyte. More than this would take too long. */
const LONGEST_END = 256 * 1024 * 1024;
const NEW_LINE = 10;

/** Entries in their order, each with the place in the file where it begins. */
type Places = Map<SessionStoreEntry, number>;

/**
 * The entries of whole lines, each made into a text by itself: a text cannot be longer than half a gigabyte. A line may
 * be cut off at the edge of what was read or still be written by the agent. `start`: where the bytes are in the file.
 */
function parseLines(bytes: Buffer, start: number): Places {
  const entries: Places = new Map();
  for (let from = 0; from < bytes.length; ) {
    const found = bytes.indexOf(NEW_LINE, from);
    const end = found < 0 ? bytes.length : found;
    try {
      if (end > from) entries.set(JSON.parse(bytes.toString("utf8", from, end)), start + from);
    } catch {
      // Not a whole line.
    }
    from = end + 1;
  }
  return entries;
}

type Read = (from: number, length: number) => Promise<Places>;

async function reading<T>(file: string, work: (size: number, read: Read, changed: number) => Promise<T>): Promise<T> {
  const handle = await open(file);
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) throw new Error(t().common.notFile);
    const { size, mtimeMs } = stats;
    const read: Read = async (from, length) => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from);
      return parseLines(buffer.subarray(0, bytesRead), from);
    };
    return await work(size, read, mtimeMs);
  } finally {
    await handle.close();
  }
}

export interface Edges {
  /** From the start and the end of the file. */
  entries: SessionStoreEntry[];
  /** Those which Claude Code itself looks at for the name and the archive: next to the end of the file, */
  ending: SessionStoreEntry[];
  /** and next to its start or its end. */
  outer: SessionStoreEntry[];
  updatedAt: number;
  size: number;
}

/** Finds something at the edges of a file, first in small ones. */
export function searchEdges<T>(file: string, find: (edges: Edges) => T | undefined): Promise<T | undefined> {
  return reading(file, async (size, read, updatedAt) => {
    for (const edge of [EDGE, LONG_EDGE]) {
      const start = await read(0, Math.min(size, edge));
      const end = size > edge ? await read(Math.max(edge, size - edge), Math.min(edge, size - edge)) : [];
      const places = [...start, ...end];
      const ending = places.filter(([, from]) => from >= size - OUTER).map(([entry]) => entry);
      // Read by itself: a line that goes on behind it is not whole there.
      const beginning = size > OUTER ? [...(await read(0, OUTER)).keys()] : [];
      const entries = places.map(([entry]) => entry);
      const found = find({ entries, ending, outer: [...beginning, ...ending], updatedAt, size });
      if (found !== undefined || size <= edge) return found;
    }
    return undefined;
  });
}

export interface Piece {
  entries: SessionStoreEntry[];
  /** Nothing more is read after it. */
  isLast: boolean;
  /** It begins where the file does. */
  isWhole: boolean;
  /** Where it begins in the file; its first line may be cut off there. */
  from: number;
  placeOf(entry: SessionStoreEntry | undefined): number | undefined;
}

export interface Reach {
  /** How much is read at first, */
  first?: number;
  /** and how much at most. */
  longest?: number;
  /** The place in the file where the reading ends, if not at its end. */
  before?: number;
}

/** Reads a file backwards, more and more of it, until `use` finds that enough. */
export function readEnd<T>(
  file: string,
  use: (piece: Piece) => Promise<T | undefined>,
  { first = END, longest = LONGEST_END, before = Number.POSITIVE_INFINITY }: Reach = {},
): Promise<T | undefined> {
  return reading(file, async (whole, read) => {
    const size = Math.min(whole, before);
    for (let length = first; ; length *= 4) {
      const wanted = Math.min(size, length, longest);
      const isWhole = wanted === size;
      const isLast = isWhole || wanted === longest;
      const places = await read(size - wanted, wanted);
      const placeOf: Piece["placeOf"] = (entry) => entry && places.get(entry);
      const result = await use({ entries: [...places.keys()], isLast, isWhole, from: size - wanted, placeOf });
      if (result !== undefined || isLast) return result;
    }
  });
}
