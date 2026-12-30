import { realpathSync } from "node:fs";
import { mkdir, readdir, realpath, rm, stat } from "node:fs/promises";
import { join, parse } from "node:path";
import { distroOf, inOneCase, isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { host } from "./host";
import { claudeProjectKey } from "./paths";
import { runIn } from "./run";

export async function makeFolder(env: EnvId, path: string): Promise<void> {
  // Profiles and conversations are for nobody but the user. Windows has the rights of the folder around them.
  if (isHost(env)) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    return;
  }
  // Linux follows its links itself.
  const { code, stderr } = await runIn(env, "sh", ["-c", 'umask 077; mkdir -p -- "$0"', path]);
  if (code !== 0) throw new Error(t().disk.notMade(path, stderr));
}

/**
 * Where a path leads after following every link, or null if there is nothing.
 * Windows cannot follow the links of Linux and says that such a folder does not exist.
 */
export async function realPath(env: EnvId, path: string): Promise<string | null> {
  if (isHost(env)) {
    return realpath(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    });
  }
  const { code, stdout } = await runIn(env, "readlink", ["-e", "--", path]);
  return code === 0 ? stdout.replace(/\n$/, "") : null;
}

/** Links in it go, what they lead to stays. */
export async function removeFolder(env: EnvId, path: string): Promise<void> {
  if (isHost(env)) return rm(path, { recursive: true, force: true });
  const { code, stderr } = await runIn(env, "rm", ["-rf", "--", path]);
  if (code !== 0) throw new Error(t().disk.notRemoved(path, stderr));
}

/** Makes `path` another name of the file `target`; for `copy` see the contract of the host. */
export async function linkFile(env: EnvId, target: string, path: string): Promise<"link" | "copy"> {
  if (isHost(env)) return host.linkFile(target, path);
  const { code, stderr } = await runIn(env, "ln", ["-s", "-T", "--", target, path]);
  if (code !== 0) throw new Error(t().disk.notLinked(path, stderr));
  return "link";
}

/** The same as `realPath`, but a system of WSL that does not answer is an error and not a missing folder. */
export async function surePath(env: EnvId, path: string): Promise<string | null> {
  const found = await realPath(env, path);
  if (found !== null || isHost(env)) return found;
  const { stdout } = await runIn(env, "sh", ["-c", '[ -e "$0" ] && echo there || echo none', path]);
  if (stdout.trim() === "none") return null;
  // It has been made between the two questions.
  const made = stdout.trim() === "there" ? await realPath(env, path) : null;
  if (made === null) throw new Error(t().disk.distroSilent(String(distroOf(env))));
  return made;
}

/** A drive of Windows that is not connected leaves an empty folder behind, or none at all. */
const FIND_IN_WSL = `for one do
  if [ -d "$one" ]; then echo there; continue; fi
  case "$one" in /mnt/?|/mnt/?/*)
    [ -n "$(ls -A "$(printf %s "$one" | cut -c1-6)" 2>/dev/null)" ] || { echo unknown; continue; };;
  esac
  echo gone
done`;
/** Windows takes no longer line of a command than about 32 000 letters. */
const LONGEST_LINE = 20_000;

type Found = "there" | "gone" | "unknown";

/** One call for many folders: every call of WSL takes a tenth of a second. */
async function findInWsl(env: EnvId, paths: string[]): Promise<Found[]> {
  const { stdout } = await runIn(env, "sh", ["-c", FIND_IN_WSL, "sh", ...paths]);
  const answers = stdout.split("\n");
  // Only a clear answer counts: the system itself may not have started.
  return paths.map((_, index) => {
    const answer = answers[index];
    return answer === "there" || answer === "gone" ? answer : "unknown";
  });
}

/** `unknown` stands for a folder that cannot be reached now, for example on a drive that is not connected. */
export async function findFolder(env: EnvId, path: string): Promise<Found> {
  if (!isHost(env)) return (await findInWsl(env, [path]))[0];
  const isThere = (place: string) =>
    stat(place).then(
      (found) => found.isDirectory(),
      (error: NodeJS.ErrnoException) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? false : null),
    );
  const found = await isThere(path);
  if (found) return "there";
  return found === false && (await isThere(parse(path).root)) ? "gone" : "unknown";
}

/** Those of the folders that are not there any more. One that cannot be reached now is none of them. */
export async function goneFolders(env: EnvId, paths: string[]): Promise<string[]> {
  if (isHost(env)) {
    const found = await Promise.all(paths.map((path) => findFolder(env, path).catch(() => "unknown")));
    return paths.filter((_, index) => found[index] === "gone");
  }
  const gone: string[] = [];
  for (let from = 0; from < paths.length; ) {
    let to = from + 1;
    for (let length = paths[from].length; to < paths.length; to++) {
      length += paths[to].length + 3;
      if (length > LONGEST_LINE) break;
    }
    const part = paths.slice(from, to);
    const found = await findInWsl(env, part);
    gone.push(...part.filter((_, index) => found[index] === "gone"));
    from = to;
  }
  return gone;
}

export async function isFolder(env: EnvId, path: string): Promise<boolean> {
  return (await findFolder(env, path)) === "there";
}

/** Compares two results of `realPath`. Windows does not care about the case of letters. */
export function samePlace(env: EnvId, a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  return inOneCase(env, a) === inOneCase(env, b);
}

/** Name of the folder with the conversations of a project. Claude Code follows the links in the path before. */
export async function conversationsKey(env: EnvId, projectPath: string): Promise<string> {
  if (!isHost(env)) return claudeProjectKey((await realPath(env, projectPath)) ?? projectPath);
  try {
    // Like Claude Code itself; the other `realpath` would also turn a network drive into its address.
    return claudeProjectKey(realpathSync(projectPath));
  } catch {
    return claudeProjectKey(projectPath);
  }
}

/** Makes `path` a link to the folder `target`. */
export async function linkFolder(env: EnvId, target: string, path: string): Promise<void> {
  if (isHost(env)) return host.linkFolder(target, path);
  const { code, stderr } = await runIn(env, "ln", ["-s", "-T", "--", target, path]);
  if (code !== 0) throw new Error(t().disk.notLinked(path, stderr));
}

const LINK_IN_WSL =
  'cd -- "$0" || exit 0; for name in *; do [ ! -e "$name/$2" ] || ln -s -T -- "$PWD/$name" "$1/$name" || exit 1; done';

/** Makes links in `to` to the folders inside of `from` that hold `file`. */
export async function linkFoldersWith(env: EnvId, file: string, from: string, to: string): Promise<void> {
  if (!isHost(env)) {
    // One call for all of them: there may be dozens, and every call of WSL takes a tenth of a second.
    const { code, stderr } = await runIn(env, "sh", ["-c", LINK_IN_WSL, from, to, file]);
    if (code !== 0) throw new Error(t().disk.notLinkedIn(to, stderr));
    return;
  }
  for (const name of await readdir(from)) {
    if (await realPath(env, join(from, name, file))) await linkFolder(env, join(from, name), join(to, name));
  }
}
