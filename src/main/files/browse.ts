import { lstat, open, readdir, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import type { FileContent } from "@shared/api";
import { isHost, pathsOf } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId, FileEntry } from "@shared/types";
import { realPath, surePath } from "../env/folders";
import { hostPath, isLinuxLink, joinEnv, shellPath } from "../env/paths";
import { runIn } from "../env/run";
import { onDisk, placeOf, refuseNetwork, relativeTo } from "./places";
import { isEditable, MAX_TEXT, versionOf, withoutBom } from "./write";

const MAX_IMAGE = 30_000_000;
/** git takes a file with a zero byte in this part for a binary one. */
const PROBE = 8000;

const IMAGES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

const FOLDERS_IN_WSL = 'for name; do [ ! -d "$name" ] || printf "%s\\0" "$name"; done';

/** A list of names for the input of a program; as arguments of a command they may be too long. */
const asInput = (names: string[]) => names.map((name) => `${name}\0`).join("");

/** Those of the links in a folder that lead to a folder. */
async function linkedFolders(env: EnvId, project: string, folder: string, links: string[]): Promise<Set<string>> {
  if (links.length === 0) return new Set();
  if (!isHost(env)) {
    const options = { cwd: folder, input: asInput(links) };
    const { stdout } = await runIn(env, "xargs", ["-0", "sh", "-c", FOLDERS_IN_WSL, "sh"], options);
    return new Set(stdout.split("\0"));
  }
  const isFolder = async (path: string) => {
    await refuseNetwork(env, project, path);
    return (await stat(path)).isDirectory();
  };
  const found = await Promise.all(links.map((name) => isFolder(join(folder, name)).catch(() => false)));
  return new Set(links.filter((_, index) => found[index]));
}

/**
 * Common files of a project can look like a bare repository with settings of its own, and git would obey them in their
 * folder, also run the command that one of them names. Versions before 2.38 do not know the first option.
 */
const NO_FOREIGN_SETTINGS = ["-c", "safe.bareRepository=explicit", "-c", "core.fsmonitor=false"];

/** Names from the list that git leaves out; none outside of a repository. */
async function ignoredOf(env: EnvId, folder: string, names: string[]): Promise<Set<string>> {
  // Not the folder of the call: `wsl.exe` would start git elsewhere if there is no such folder.
  const command = ["-C", folder, ...NO_FOREIGN_SETTINGS, "check-ignore", "-z", "--stdin"];
  const { code, stdout } = await runIn(env, "git", command, { input: asInput(names) });
  return new Set(code === 0 ? stdout.split("\0") : []);
}

/** The names as they are on the disk: Windows takes any spelling, but git does not know its own files by another one. */
async function asOnDisk(env: EnvId, folder: string, names: string[]): Promise<string[]> {
  if (!pathsOf(env).anyCase) return names;
  const found = await readdir(folder).catch((): string[] => []);
  const same = (name: string) => found.find((other) => other.toLowerCase() === name.toLowerCase());
  return names.map((name) => (found.includes(name) ? name : (same(name) ?? name)));
}

/**
 * Those of the files of a project that git ignores. Each folder is asked itself, as for its list: it may belong to a
 * repository inside of the project, or lie behind a link to another computer, where nothing is asked.
 */
export async function ignoredFiles(env: EnvId, project: string, files: string[]): Promise<string[]> {
  const folderOf = (file: string) => file.slice(0, file.lastIndexOf("/") + 1);
  const inFolder = async (folder: string) => {
    const place = folder ? placeOf(env, project, folder) : project;
    const allowed = await refuseNetwork(env, project, place).then(
      () => true,
      () => false,
    );
    if (!allowed) return [];
    const names = files.filter((file) => folderOf(file) === folder);
    const spelled = names.map((name) => name.slice(folder.length));
    const own = await asOnDisk(env, place, spelled);
    const found = await ignoredOf(env, place, own);
    return names.filter((_, index) => found.has(own[index]));
  };
  return (await Promise.all([...new Set(files.map(folderOf))].map(inFolder))).flat();
}

/** Entries of a folder; `null` if it is gone. */
async function readFolder(env: EnvId, project: string, folder: string) {
  try {
    return await readdir(await onDisk(env, project, folder), { withFileTypes: true });
  } catch (error) {
    // A system of WSL that does not answer looks the same, so it is asked itself.
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" && (isHost(env) || (await surePath(env, folder)) === null)) return null;
    throw new Error(t().disk.folderNotOpened(folder, message));
  }
}

/** Content of a folder of the project, folders first. `path` is relative, an empty one is the project itself. */
export async function listFolder(env: EnvId, project: string, path: string): Promise<FileEntry[]> {
  const folder = path ? placeOf(env, project, path) : project;
  const found = await readFolder(env, project, folder);
  // An open folder that has been removed meanwhile is simply empty.
  if (!found && path) return [];
  if (!found) throw new Error(t().disk.projectGone(folder));
  const entries = found.filter(({ name }) => name !== ".git");
  const names = entries.map(({ name }) => name);
  const links = entries.filter((entry) => entry.isSymbolicLink()).map(({ name }) => name);
  const [ignored, linked] = await Promise.all([
    ignoredOf(env, folder, names),
    linkedFolders(env, project, folder, links),
  ]);
  return entries
    .map((entry) => ({
      name: entry.name,
      path: path ? `${path}/${entry.name}` : entry.name,
      dir: entry.isDirectory() || linked.has(entry.name),
      ignored: ignored.has(entry.name),
    }))
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
}

export async function readContent(env: EnvId, project: string, path: string): Promise<FileContent> {
  const place = placeOf(env, project, path);
  const handle = await open(await onDisk(env, project, place)).catch(() => {
    throw new Error(t().disk.fileNotOpened(place));
  });
  try {
    const { size } = await handle.stat();
    const mime = IMAGES[extname(place).toLowerCase()];
    if (size > (mime ? MAX_IMAGE : MAX_TEXT)) return { kind: "too-large", size };
    const data = await handle.readFile();
    if (mime) return { kind: "image", dataUrl: `data:${mime};base64,${data.toString("base64")}`, size };
    if (data.subarray(0, PROBE).includes(0)) return { kind: "binary", size };
    const text = withoutBom(data.toString("utf8"));
    return { kind: "text", text, size, version: versionOf(data), editable: isEditable(data) };
  } finally {
    await handle.close();
  }
}

/** Whether the way to a place leads through a link of Linux, which Windows cannot follow. */
async function isBehindLink(env: EnvId, place: string): Promise<boolean> {
  for (let path = place; path; path = path.slice(0, path.lastIndexOf("/"))) {
    const found = await lstat(hostPath(env, path)).then(
      (entry) => entry.isSymbolicLink(),
      (error: NodeJS.ErrnoException) => (isLinuxLink(error) ? true : null),
    );
    if (found !== null) return found;
  }
  return false;
}

async function isFile(env: EnvId, project: string, place: string): Promise<boolean> {
  await refuseNetwork(env, project, place);
  const found = await stat(hostPath(env, place)).catch(() => null);
  if (found || isHost(env)) return found?.isFile() ?? false;
  // Asking Linux about every word that is no file would take too long.
  const real = (await isBehindLink(env, place)) ? await realPath(env, place) : null;
  return real !== null && (await stat(hostPath(env, real))).isFile();
}

/** Where a folder is without the links of Linux on the way to it, so that not every name in it counts as behind one. */
async function withoutLinks(env: EnvId, folder: string): Promise<string> {
  if (isHost(env) || !(await isBehindLink(env, folder))) return folder;
  return (await realPath(env, folder)) ?? folder;
}

/**
 * Finds the files that a program in a terminal has named, in the order of `names`. A short name counts from the first of
 * the folders that has it. Only existing files count, so any word may be asked about.
 */
export async function existingFiles(
  env: EnvId,
  project: string,
  names: string[],
  folders = [project],
): Promise<(string | null)[]> {
  const starts = await Promise.all(
    folders.map(async (folder) => ({ folder, real: await withoutLinks(env, folder).catch(() => folder) })),
  );
  const find = async (name: string): Promise<string | null> => {
    for (const { folder, real } of starts) {
      try {
        const place = placeOf(env, project, placeOf(env, folder, shellPath(env, name)));
        const inside = real === folder ? undefined : relativeTo(env, folder, place);
        const reached = inside ? joinEnv(env, real, inside) : place;
        if (await isFile(env, project, reached)) return relativeTo(env, project, place) ?? place;
      } catch {
        // Not a name of a file, or one that must not be opened.
      }
    }
    return null;
  };
  return Promise.all(names.map(find));
}

/** Full paths of files from the tree, as Windows sees them. */
export function windowsPaths(env: EnvId, project: string, paths: string[]): string[] {
  return paths.map((path) => hostPath(env, placeOf(env, project, path)));
}
