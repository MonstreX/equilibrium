import { lstat, readlink, stat } from "node:fs/promises";
import { dirname, join, parse, resolve, sep } from "node:path";
import { inOneCase, isHost, pathsOf } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { surePath } from "../env/folders";
import { host } from "../env/host";
import { hostPath, isAbsolute, joinEnv, normalizePath } from "../env/paths";

const isNetwork = (path: string) => /^[\\/]{2}/.test(path);
const refused = (path: string) => new Error(t().disk.networkRefused(path));

/**
 * Full path of a file, native to the environment. `path` is relative to the project or absolute.
 * Windows signs in to any computer named in a network path, so such paths are not accepted.
 */
export function placeOf(env: EnvId, project: string, path: string): string {
  if (!isAbsolute(env, path)) return normalizePath(env, joinEnv(env, project, path));
  const place = normalizePath(env, path);
  if (isNetwork(place) && !relativeTo(env, project, place)) throw refused(path);
  return place;
}

/** Path inside the project with `/` between the folders, or nothing if the place is outside of it. */
export function relativeTo(env: EnvId, project: string, place: string): string | undefined {
  const { separator } = pathsOf(env);
  const root = `${project.replace(/[\\/]+$/, "")}${separator}`;
  if (!inOneCase(env, place).startsWith(inOneCase(env, root))) return undefined;
  return place.slice(root.length).replaceAll(separator, "/");
}

/** More links after each other than this lead in a circle. */
const MAX_LINKS = 40;

/** The path with its first link replaced by the target, or `null` if there is no link in it. */
async function afterFirstLink(path: string): Promise<string | null> {
  const { root } = parse(path);
  const parts = path.slice(root.length).split(sep).filter(Boolean);
  let here = root;
  for (const [index, part] of parts.entries()) {
    here = join(here, part);
    const found = await lstat(here).catch(() => null);
    if (!found) return null;
    if (!found.isSymbolicLink()) continue;
    const target = await readlink(here);
    return resolve(dirname(here), target, ...parts.slice(index + 1));
  }
  return null;
}

/** Fails if a link on the way leads to another computer: Windows would sign in there while following it. */
export async function refuseNetwork(env: EnvId, project: string, place: string): Promise<void> {
  let path = resolve(hostPath(env, place));
  // The folders of a WSL system look like those of another computer.
  if (!isHost(env) && isNetwork(path)) return;
  const inside = resolve(hostPath(env, project));
  for (let links = 0; links < MAX_LINKS; links++) {
    if (isNetwork(path) && !relativeTo(host.env, inside, path)) throw refused(path);
    const next = await afterFirstLink(path);
    if (next === null) return;
    path = next;
  }
}

/** Where Windows finds the file or folder: it cannot follow the links of Linux. */
export async function onDisk(env: EnvId, project: string, place: string): Promise<string> {
  await refuseNetwork(env, project, place);
  const here = hostPath(env, place);
  if (isHost(env)) return here;
  const reached = await stat(here).then(
    () => true,
    () => false,
  );
  const real = reached ? null : await surePath(env, place);
  return real ? hostPath(env, real) : here;
}

/** The same for the thing itself, also if it is a link. */
export async function placeInFolder(env: EnvId, project: string, place: string): Promise<string> {
  const cut = place.lastIndexOf(pathsOf(env).separator);
  const folder = await onDisk(env, project, place.slice(0, cut + 1));
  return join(folder, place.slice(cut + 1));
}
