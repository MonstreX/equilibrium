import { mkdir, stat } from "node:fs/promises";
import { isHost, isWindows } from "@shared/env";
import { folderIn } from "@shared/new-project";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { isAbsolute } from "./paths";
import { runIn } from "./run";

type Made = "made" | "there";

/** Codes of its own: what the programs of Linux say is in the language of the user. */
const MAKE_IN_WSL = '[ -d "$0" ] || exit 43; [ ! -d "$1" ] || exit 44; mkdir -- "$1"';

async function inWsl(env: EnvId, place: string, path: string): Promise<Made> {
  const { code, stderr } = await runIn(env, "sh", ["-c", MAKE_IN_WSL, place, path]);
  if (code === 0) return "made";
  if (code === 44) return "there";
  throw new Error(code === 43 ? t().common.folderNotFound(place) : t().disk.notMade(path, stderr.trim()));
}

const isFolder = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() ?? false;

async function onHost(place: string, path: string): Promise<Made> {
  try {
    await mkdir(path);
    return "made";
  } catch (error) {
    if (await isFolder(path)) return "there";
    if (!(await isFolder(place))) throw new Error(t().common.folderNotFound(place));
    throw new Error(t().disk.notMade(path, error instanceof Error ? error.message : String(error)));
  }
}

/** `\dev` of Windows is absolute, too, but on the drive the app happens to run on. */
const isWhole = (env: EnvId, path: string): boolean =>
  isWindows(env) ? /^([a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(path) : isAbsolute(env, path);

/**
 * Makes one folder for the user's own files, with the usual rights. Nothing changes if it is there already: then the
 * answer is `there`.
 */
export async function newFolder(env: EnvId, place: string, name: string): Promise<Made> {
  // Any other path would begin where the app was started.
  if (!isWhole(env, place)) throw new Error(t().common.folderNotFound(place));
  const path = folderIn(env, place, name);
  return isHost(env) ? onHost(place, path) : inWsl(env, place, path);
}
