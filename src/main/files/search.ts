import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { EnvId } from "@shared/types";
import { hostPath } from "../env/paths";
import { runIn } from "../env/run";

const FRESH_MS = 15_000;
const MAX_FOUND = 50;
const MAX_WALKED = 20_000;
const SKIPPED = new Set([".git", "node_modules"]);

/** Files of a folder without git, up to a limit, so that a huge folder does not stop the search. */
async function walk(folder: string): Promise<string[]> {
  const files: string[] = [];
  const queue = [""];
  while (queue.length > 0 && files.length < MAX_WALKED) {
    const place = queue.shift() ?? "";
    const entries = await readdir(join(folder, place), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const path = place ? `${place}/${entry.name}` : entry.name;
      if (entry.isFile()) files.push(path);
      else if (entry.isDirectory() && !SKIPPED.has(entry.name)) queue.push(path);
    }
  }
  return files;
}

async function listFiles(env: EnvId, path: string): Promise<string[]> {
  // Not the folder of the call: `wsl.exe` would start git elsewhere if there is no such folder.
  const list = (...kinds: string[]) => runIn(env, "git", ["-C", path, "ls-files", "-z", ...kinds]);
  // The index still has files that are gone from the disk.
  const [listed, gone] = await Promise.all([list("--cached", "--others", "--exclude-standard"), list("--deleted")]);
  if (listed.code !== 0) return walk(hostPath(env, path));
  const namesOf = ({ stdout }: { stdout: string }) => new Set(stdout.split("\0").filter(Boolean));
  const missing = namesOf(gone);
  return [...namesOf(listed)].filter((name) => !missing.has(name));
}

/** The smaller, the better: the name of the file counts more than its folder, a short path more than a long one. */
function rank(path: string, wanted: string): number {
  const lower = path.toLowerCase();
  if (!lower.includes(wanted)) return Number.POSITIVE_INFINITY;
  const name = lower.slice(lower.lastIndexOf("/") + 1);
  if (name.startsWith(wanted)) return path.length;
  return path.length + (name.includes(wanted) ? 1000 : 2000);
}

export function pickFiles(files: string[], query: string): string[] {
  const wanted = query.toLowerCase().replaceAll("\\", "/");
  return files
    .map((path) => ({ path, rank: rank(path, wanted) }))
    .filter((found) => found.rank < Number.POSITIVE_INFINITY)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_FOUND)
    .map(({ path }) => path);
}

const lists = new Map<string, { at: number; files: Promise<string[]> }>();

/** Paths relative to the project, with `/` between the folders. */
export async function searchFiles(env: EnvId, path: string, query: string): Promise<string[]> {
  const key = `${env}\n${path}`;
  let list = lists.get(key);
  if (!list || Date.now() - list.at > FRESH_MS) {
    list = { at: Date.now(), files: listFiles(env, path) };
    lists.set(key, list);
  }
  return pickFiles(await list.files, query);
}
