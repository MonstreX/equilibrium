import { readFile, rm, writeFile } from "node:fs/promises";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { linkFolder, makeFolder, realPath, samePlace } from "../env/folders";
import { contentsOf, copyMissing, moveFolder, removeFiles } from "../env/merge";
import { hostPath, joinEnv } from "../env/paths";

export type ShareResult =
  | { status: "ok" }
  /** The profile has its own conversations of the project; nothing has been changed yet. */
  | { status: "merge"; files: number; links: string[]; backupDir: string };

export interface Share {
  env: EnvId;
  /** Profile whose conversations all the others use. */
  main: string;
  profile: string;
  /** Path of the folder that becomes common, inside of a profile. */
  folder: string[];
  /** The user has agreed to merge two sets of conversations; the profile's own folder goes to this place. */
  backupDir?: string;
}

/** Two folders that become one. */
interface Merge {
  env: EnvId;
  shared: string;
  own: string;
  /** Exists from the consent to the end of the merge and holds the path of the backup, so a crash loses nothing. */
  note: string;
}

function stamp(): string {
  return new Date().toISOString().slice(0, 23).replaceAll(/[:.]/g, "-");
}

/** The folder with all links in its path followed: Windows cannot follow those of Linux. */
async function realFolder(env: EnvId, path: string): Promise<string> {
  await makeFolder(env, path);
  return (await realPath(env, path)) ?? path;
}

/** The own folder is already in the backup; the last step makes the link, so with the link everything is done. */
async function complete({ env, shared, own, note }: Merge, backup: string): Promise<void> {
  const made = await copyMissing(env, backup, shared);
  try {
    await linkFolder(env, shared, own);
  } catch (error) {
    // The next try would take these copies for conversations of the main profile.
    await removeFiles(env, shared, made);
    throw error;
  }
  await rm(hostPath(env, note), { force: true });
}

/** Goes on with a merge that was cut short: the user has already agreed to it. */
async function finishEarlier(merge: Merge): Promise<void> {
  const { env, shared, own, note } = merge;
  const noteHere = hostPath(env, note);
  const backup = await readFile(noteHere, "utf8").catch(() => null);
  if (backup === null) return;
  const moved = (await realPath(env, backup)) !== null;
  const target = await realPath(env, own);
  if (moved && target === null) return complete(merge, backup);
  // An agent outside of the app has made the folder anew; what is in it now is a matter of a new question.
  if (moved && !samePlace(env, target, shared)) await copyMissing(env, backup, shared);
  await rm(noteHere, { force: true });
}

async function begin(merge: Merge, backup: string): Promise<void> {
  const { env, own, note } = merge;
  const noteHere = hostPath(env, note);
  await writeFile(noteHere, backup);
  await moveFolder(env, own, backup).catch(async (error: Error) => {
    await rm(noteHere, { force: true });
    throw new Error(t().accounts.folderBusy(own, error.message));
  });
  try {
    await complete(merge, backup);
  } catch (error) {
    if ((await realPath(env, own)) !== null) {
      throw new Error(t().accounts.folderMadeAgain(own, backup));
    }
    await moveFolder(env, backup, own);
    await rm(noteHere, { force: true });
    throw error;
  }
}

/**
 * The folder in `profile` becomes a link to the folder in `main`. Nothing is ever deleted: the profile's own folder is
 * moved to a backup as a whole. Two calls for one profile must not run at the same time.
 */
export async function shareFolder({ env, main, profile, folder, backupDir }: Share): Promise<ShareResult> {
  const key = folder[folder.length - 1];
  const shared = await realFolder(env, joinEnv(env, main, ...folder));
  const own = joinEnv(env, await realFolder(env, joinEnv(env, profile, ...folder.slice(0, -1))), key);
  const backups = joinEnv(env, profile, "backups", "ade");
  const merge: Merge = { env, shared, own, note: joinEnv(env, await realFolder(env, backups), `${key}.merge`) };
  await finishEarlier(merge);

  const target = await realPath(env, own);
  if (target === null) {
    await linkFolder(env, shared, own);
    return { status: "ok" };
  }
  if (samePlace(env, target, shared)) return { status: "ok" };
  if (!samePlace(env, target, own)) {
    throw new Error(t().accounts.folderLinked(own, target));
  }
  const { files, links } = await contentsOf(env, own);
  const backup = backupDir ?? joinEnv(env, backups, `${key}-${stamp()}`);
  if (files.length + links.length > 0 && !backupDir) {
    return { status: "merge", files: files.length, links, backupDir: backup };
  }
  await begin(merge, backup);
  return { status: "ok" };
}
