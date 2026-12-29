import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rename, rm } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { isHost } from "@shared/env";
import type { EnvId } from "@shared/types";
import { hostPath } from "./paths";
import { runIn } from "./run";

const COPY_MS = 10 * 60_000;

/**
 * Copies inside of Linux keep the rights of the files. `$0` is the target, the arguments are files. Every file appears
 * under its own name only when it is complete, and then its name is printed.
 */
const COPY_IN_WSL = `for file; do
  [ -e "$0/$file" ] && continue
  mkdir -p -- "$0/\${file%/*}" && cp -p -- "$file" "$0/$file.ade-part" && mv -f -- "$0/$file.ade-part" "$0/$file" || {
    rm -f -- "$0/$file.ade-part"; exit 1
  }
  printf '%s\\n' "$file"
done`;

/** What a folder holds, without the folders themselves. Links are not followed. */
export async function contentsOf(env: EnvId, folder: string): Promise<{ files: string[]; links: string[] }> {
  const here = hostPath(env, folder);
  const entries = (await readdir(here, { recursive: true, withFileTypes: true })).filter(
    (entry) => !entry.isDirectory(),
  );
  const names = (wanted: boolean) =>
    entries
      .filter((entry) => entry.isFile() === wanted)
      .map((entry) => relative(here, join(entry.parentPath, entry.name)));
  return { files: names(true), links: names(false) };
}

/** An open file inside of a folder does not let Windows move it. */
export async function moveFolder(env: EnvId, from: string, to: string): Promise<void> {
  if (isHost(env)) return rename(from, to);
  const { code, stderr } = await runIn(env, "mv", ["-T", "--", from, to]);
  if (code !== 0) throw new Error(stderr.trim());
}

export async function removeFiles(env: EnvId, folder: string, names: string[]): Promise<void> {
  await Promise.all(names.map((name) => rm(join(hostPath(env, folder), name), { force: true })));
}

async function copyOnHost(env: EnvId, from: string, to: string, made: string[]): Promise<void> {
  for (const file of (await contentsOf(env, from)).files) {
    const copy = join(to, file);
    if (existsSync(copy)) continue;
    await mkdir(dirname(copy), { recursive: true, mode: 0o700 });
    // If the app is ended here, half of a file must not look like a conversation.
    const part = `${file}.ade-part`;
    made.push(part, file);
    await copyFile(join(from, file), join(to, part));
    await rename(join(to, part), copy);
  }
}

async function copyInWsl(env: EnvId, from: string, to: string, made: string[]): Promise<void> {
  const script = 'umask 077; cd -- "$0" && find . -type f -exec sh -c "$2" "$1" {} +';
  const { code, stdout, stderr } = await runIn(env, "sh", ["-c", script, from, to, COPY_IN_WSL], { timeout: COPY_MS });
  made.push(...stdout.split("\n").filter(Boolean));
  if (code !== 0) throw new Error(stderr.trim());
}

/**
 * Copies what the target does not have and returns the names of the copies. A file that exists in both places stays as
 * it is in the target. If something goes wrong, the target is again as it was.
 */
export async function copyMissing(env: EnvId, from: string, to: string): Promise<string[]> {
  const made: string[] = [];
  try {
    if (isHost(env)) await copyOnHost(env, from, to, made);
    else await copyInWsl(env, from, to, made);
    return made;
  } catch (error) {
    await removeFiles(env, to, made);
    throw error;
  }
}
