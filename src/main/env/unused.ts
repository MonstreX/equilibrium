import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** Command lines of all processes of the user in Linux. */
async function commandLines(): Promise<string[]> {
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  return Promise.all(pids.map((pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")));
}

/** Deletes the folders in `parent` that are not `kept` and that no program runs from. */
export async function removeUnused(parent: string, kept: string): Promise<void> {
  const [names, lines] = await Promise.all([readdir(parent), commandLines()]);
  const unused = names.filter((name) => {
    const folder = join(parent, name);
    return name !== kept && !lines.some((line) => line.includes(`${folder}/`));
  });
  await Promise.all(unused.map((name) => rm(join(parent, name), { recursive: true, force: true })));
}

/** Deletes what was begun here with this name and has not been touched for a day. */
export async function removeLeftovers(parent: string, prefix: string): Promise<void> {
  const dayAgo = Date.now() - 24 * 60 * 60_000;
  for (const name of await readdir(parent)) {
    if (!name.startsWith(prefix)) continue;
    const { mtimeMs } = await stat(join(parent, name));
    if (mtimeMs < dayAgo) await rm(join(parent, name), { recursive: true, force: true });
  }
}
