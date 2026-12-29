import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import type { SaveResult } from "@shared/api";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { onDisk, placeOf } from "./places";

/** The app shows and changes no longer texts. */
export const MAX_TEXT = 1_000_000;
/** The sign that some programs put before the text of a file. */
const BOM = "\ufeff";
const LINES = /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g;

/** Tells whether a file is still the one that has been read. */
export const versionOf = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

/** Whether every byte of the file comes back when its text is written. */
export const isEditable = (data: Buffer): boolean => isUtf8(data) && !data.includes(0);

export const withoutBom = (text: string): string => (text.startsWith(BOM) ? text.slice(1) : text);

const linesOf = (text: string): string[] => text.match(LINES) ?? [];
const plain = (text: string): string => text.replace(/\r\n?/g, "\n");
const endOf = (line: string): string => line.match(/[\r\n]+$/)?.[0] ?? "";

/** The kind of line ends most lines have. */
function usualEnd(lines: string[]): string {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(endOf(line), (counts.get(endOf(line)) ?? 0) + 1);
  counts.delete("");
  return [...counts].sort(([, one], [, other]) => other - one)[0]?.[0] ?? "\n";
}

type Places = Map<string, number[]>;

/** Where every line stands, from the first place to the last one. */
function placesOf(lines: string[]): Places {
  const places: Places = new Map();
  for (const [index, line] of lines.entries()) {
    const known = places.get(line);
    if (known) known.push(index);
    else places.set(line, [index]);
  }
  return places;
}

/** The first of the places that is not before `from`. */
function firstFrom(places: number[], from: number): number | undefined {
  let [low, high] = [0, places.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (places[middle] < from) low = middle + 1;
    else high = middle;
  }
  return places[low];
}

interface Gap {
  /** New lines that are not known. */
  lines: string[];
  /** The old lines they may be. */
  from: number;
  to: number;
}

/** Looks for the lines in their order: one may stand there more than once, and others may be new. */
function inOrder({ lines, from, to }: Gap, places: Places): number[] {
  let next = from;
  return lines.map((line) => {
    const place = firstFrom(places.get(line) ?? [], next);
    if (place === undefined || place >= to) return -1;
    next = place + 1;
    return place;
  });
}

const kept = (found: number[]): number => found.filter((place) => place >= 0).length;

/** The old places of the lines between two known ones. */
function fillGap(gap: Gap, old: string[], places: Places): number[] {
  const { lines, from, to } = gap;
  const ordered = inOrder(gap, places);
  if (to - from !== lines.length) return ordered;
  // As many lines as before: most likely some were only changed, and the others are where they were.
  const same = lines.map((line, index) => (old[from + index] === line ? from + index : -1));
  return kept(same) >= kept(ordered) ? same : ordered;
}

function fillGaps(fresh: string[], found: number[], old: string[], places: Places): void {
  let from = 0;
  let index = 0;
  while (index < fresh.length) {
    let end = index;
    while (end < fresh.length && found[end] === -1) end++;
    const to = found[end] ?? old.length;
    // If the known line behind the gap was moved up, it does not say where the gap ends.
    const gap = { lines: fresh.slice(index, end), from, to: to >= from ? to : old.length };
    for (const place of fillGap(gap, old, places)) {
      found[index] = place;
      index++;
    }
    from = to + 1;
    index = end + 1;
  }
}

/**
 * For every new line the place of the old one it was, or -1. As in Heckel's way to compare files, lines that stand once
 * in both texts are the same, also if they were moved, and so are equal lines next to those and at both ends.
 */
function findOld(old: string[], fresh: string[]): number[] {
  const [oldPlaces, freshPlaces] = [placesOf(old), placesOf(fresh)];
  const found = fresh.map((line) => {
    const places = oldPlaces.get(line);
    return places?.length === 1 && freshPlaces.get(line)?.length === 1 ? places[0] : -1;
  });
  const extend = (index: number, place: number) => {
    if (found[index] === -1 && place >= 0 && old[place] === fresh[index]) found[index] = place;
  };
  for (let index = 0; index < fresh.length; index++) {
    const before = index === 0 ? -1 : found[index - 1];
    if (index === 0 || before >= 0) extend(index, before + 1);
  }
  for (let index = fresh.length - 1; index >= 0; index--) {
    extend(index, (index === fresh.length - 1 ? old.length : found[index + 1]) - 1);
  }
  fillGaps(fresh, found, old, oldPlaces);
  return found;
}

/** The new text as the file had the old one: with its sign at the start and its line ends, also where they differ. */
export function likeBefore(before: string, text: string): string {
  const old = linesOf(withoutBom(before));
  const fresh = linesOf(plain(text));
  const usual = usualEnd(old);
  const places = findOld(old.map(plain), fresh);
  const lines = fresh.map((line, index) => old[places[index]] ?? line.replace("\n", usual));
  return (before.startsWith(BOM) ? BOM : "") + lines.join("");
}

/** Reads from the start of the file, at most as much as the app shows. */
async function readStart(handle: FileHandle): Promise<Buffer> {
  const { size } = await handle.stat();
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(size, MAX_TEXT + 1)), 0, undefined, 0);
  return buffer.subarray(0, bytesRead);
}

/** Opens the file; `null` if there is none and none may be made. */
async function openFor(path: string, create: boolean): Promise<FileHandle | null> {
  try {
    return await open(path, "r+");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return create ? open(path, "wx+") : null;
  }
}

function refuseLong(bytes: number): void {
  if (bytes > MAX_TEXT) throw new Error(t().disk.tooLong);
}

/**
 * Puts the text into a file. `version` is the one the text was made from: a file that has changed since then or is gone
 * stays as it is; with `null` it is written all the same. The file is not replaced by another one, so its rights and the
 * links to it stay.
 */
export async function writeContent(
  env: EnvId,
  project: string,
  path: string,
  text: string,
  version: string | null,
): Promise<SaveResult> {
  // Before the file is opened: one that is gone would be made and stay empty.
  refuseLong(Buffer.byteLength(text));
  const place = placeOf(env, project, path);
  const target = await onDisk(env, project, place);
  try {
    const handle = await openFor(target, version === null);
    if (!handle) return { status: "changed" };
    try {
      const before = await readStart(handle);
      if (version !== null && versionOf(before) !== version) return { status: "changed" };
      // The line ends of the file may be longer than those of the text.
      const data = Buffer.from(likeBefore(before.toString("utf8"), text));
      refuseLong(data.length);
      await handle.writeFile(data);
      await handle.truncate(data.length);
      await handle.sync();
      return { status: "saved", version: versionOf(data) };
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw new Error(t().disk.notWritten(place, (error as Error).message));
  }
}
