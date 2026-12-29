import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream";
import { createZstdDecompress } from "node:zlib";

/** So much is worked on at once; a search or a stop waits for that long. */
const CHUNK = 2 * 1024 * 1024;
/** A line with pictures may be long. A longer one is left out. */
const LONGEST = 32 * 1024 * 1024;
const NEW_LINE = 10;

/** What the user or the agent has said in a conversation. */
export interface SaidText {
  text: string;
  isMine: boolean;
  at?: number;
}

/** Finds what was said in a line of a file, if anything. */
export type Said = (line: Buffer) => SaidText | undefined;

export interface Lines {
  lines: Buffer[];
  /** Where the last of them ends in the file, unpacked. */
  end: number;
}

/** Codex packs the files of conversations that have rested for a while. */
export const isPacked = (path: string): boolean => path.endsWith(".zst");

async function* chunksOf(path: string, from: number): AsyncGenerator<Buffer> {
  if (isPacked(path)) {
    const unpacked = createZstdDecompress({ chunkSize: CHUNK });
    // Whoever reads learns of a failure from the last of the streams.
    pipeline(createReadStream(path), unpacked, () => undefined);
    for await (const chunk of unpacked) yield chunk as Buffer;
    return;
  }
  const handle = await open(path);
  try {
    for (let place = from; ; ) {
      const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(CHUNK), 0, CHUNK, place);
      if (bytesRead === 0) return;
      place += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

/** The whole lines of a file from a place on. The last one may still be written by the agent and is left for later. */
export async function* linesOf(path: string, from = 0, longest = LONGEST): AsyncGenerator<Lines> {
  let rest: Buffer = Buffer.alloc(0);
  let end = from;
  /** So much of a line that is too long has been thrown away. */
  let dropped = 0;
  for await (const chunk of chunksOf(path, from)) {
    const bytes = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
    const lines: Buffer[] = [];
    let start = 0;
    for (let found = bytes.indexOf(NEW_LINE); found >= 0; found = bytes.indexOf(NEW_LINE, start)) {
      if (dropped === 0) lines.push(bytes.subarray(start, found));
      end += dropped + found + 1 - start;
      dropped = 0;
      start = found + 1;
    }
    rest = bytes.subarray(start);
    if (dropped > 0 || rest.length > longest) {
      dropped += rest.length;
      rest = Buffer.alloc(0);
    }
    if (lines.length > 0) yield { lines, end };
  }
}

/** The bytes before a place: they tell whether a file only goes on or is another one now. */
export async function bytesBefore(path: string, place: number, length: number): Promise<Buffer> {
  const handle = await open(path);
  try {
    const wanted = Math.min(place, length);
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(wanted), 0, wanted, place - wanted);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
