import { closeSync, createReadStream, fstatSync, openSync, readSync } from "node:fs";
import { createGunzip, gunzipSync } from "node:zlib";

function piece(file: string, from: number, length: number): Buffer {
  const handle = openSync(file, "r");
  try {
    const start = from < 0 ? Math.max(0, fstatSync(handle).size + from) : from;
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, readSync(handle, buffer, 0, length, start));
  } finally {
    closeSync(handle);
  }
}

/** A zip has a list of its files at the end, with their sizes. */
function ofZip(file: string): number {
  // The end of the list may only be followed by a comment, and ours have none.
  const tail = piece(file, -22, 22);
  if (tail.readUInt32LE(0) !== 0x06054b50) throw new Error(`${file} has no list of its files`);
  const list = piece(file, tail.readUInt32LE(16), tail.readUInt32LE(12));
  let sum = 0;
  for (let at = 0; at < list.length; ) {
    sum += list.readUInt32LE(at + 24);
    at += 46 + list.readUInt16LE(at + 28) + list.readUInt16LE(at + 30) + list.readUInt16LE(at + 32);
  }
  return sum;
}

async function ofGz(file: string): Promise<number> {
  let sum = 0;
  for await (const part of createReadStream(file).pipe(createGunzip())) sum += part.length;
  return sum;
}

/** A package of Debian tells it itself, in the second of its parts: `control.tar.gz`, see `release.ts`. */
function ofDeb(file: string): number {
  const [magic, head] = [8, 60];
  const sizeAt = (at: number) => Number.parseInt(piece(file, at + 48, 10).toString("latin1"), 10);
  const first = sizeAt(magic);
  const second = magic + head + first + (first % 2);
  const control = gunzipSync(piece(file, second + head, sizeAt(second))).toString("utf8");
  const kilobytes = /^Installed-Size: (\d+)$/m.exec(control)?.[1];
  if (!kilobytes) throw new Error(`${file} does not tell its size`);
  return Number(kilobytes) * 1024;
}

/** How many bytes the files in a package take, on whatever system it is asked. */
export async function unpackedSize(file: string): Promise<number> {
  if (file.endsWith(".zip")) return ofZip(file);
  return file.endsWith(".deb") ? ofDeb(file) : ofGz(file);
}
