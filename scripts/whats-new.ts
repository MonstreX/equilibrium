import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

export const NOTES = "whats-new.json";

/** The files of a release and the copies of the app that take them, see `src/main/update/placement.ts`. */
export const filesOf = (name: string, version: string): Record<string, string> => ({
  "windows-x64": `${name}-${version}-windows-x64.zip`,
  "linux-x64": `${name}-${version}-linux-x64.tar.gz`,
  "linux-x64-deb": `${name.toLowerCase()}_${version}_amd64.deb`,
});

async function sumOf(file: string): Promise<string> {
  const sum = createHash("sha256");
  await pipeline(createReadStream(file), sum);
  return sum.digest("hex");
}

/**
 * Writes the file that every release has beside its packages: what is new, and the sizes and the sum of those packages that
 * are in the folder. Returns the names of those that are not there yet.
 */
export async function writeNotes(
  source: string,
  folder: string,
  { name, version }: { name: string; version: string },
  unpackedSize: (file: string) => Promise<number>,
): Promise<string[]> {
  const notes = JSON.parse(readFileSync(source, "utf8"));
  if (notes.version !== version) throw new Error(`${source} is about ${notes.version}, the app is ${version}`);
  const all = Object.entries(filesOf(name, version));
  const there = all.filter(([, file]) => existsSync(join(folder, file)));
  const files = [];
  for (const [target, file] of there) {
    const path = join(folder, file);
    const [unpacked, sha256] = [await unpackedSize(path), await sumOf(path)];
    files.push({ for: target, name: file, size: statSync(path).size, unpacked, sha256 });
  }
  writeFileSync(join(folder, NOTES), `${JSON.stringify({ ...notes, files }, null, 2)}\n`);
  return all.filter((one) => !there.includes(one)).map(([, file]) => file);
}
