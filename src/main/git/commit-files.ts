import type { GitFileChange } from "@shared/git";
import type { EnvId } from "@shared/types";
import { output } from "./call";

/** Reads `--name-status -z`: a letter, then a name; of a renamed or copied file the old name comes first. */
export function parseNames(text: string): GitFileChange[] {
  const parts = text.split("\0");
  const files: GitFileChange[] = [];
  for (let index = 0; index < parts.length; index++) {
    const status = parts[index].trim().charAt(0);
    if (!status) continue;
    const oldPath = status === "R" || status === "C" ? parts[++index] : undefined;
    files.push({ path: parts[++index], status, ...(oldPath && { oldPath }) });
  }
  return files;
}

/** Reads `--numstat -z`: lines that came and went, then the name; of a renamed file both names follow. None for a picture. */
export function parseNumbers(text: string): Map<string, { added: number; removed: number }> {
  const parts = text.split("\0");
  const found = new Map<string, { added: number; removed: number }>();
  for (let index = 0; index < parts.length; index++) {
    const [, added, removed, name] = parts[index].match(/^(\d+|-)\t(\d+|-)\t([\s\S]*)$/) ?? [];
    if (added === undefined) continue;
    if (!name) index += 2;
    const path = name || parts[index];
    if (added !== "-") found.set(path, { added: Number(added), removed: Number(removed) });
  }
  return found;
}

/** What a commit has changed in the folder, against its first parent as its diff does. */
export async function commitFiles(env: EnvId, path: string, hash: string): Promise<GitFileChange[]> {
  // The first commit has no parent; the user's settings may leave its changes out.
  const show = ["-c", "log.showRoot=true", "show", "--format=", "--no-show-signature", "-m", "--first-parent"];
  return parseNames(await output(env, path, [...show, "--name-status", "-z", "-M", "--relative", hash, "--"]));
}
