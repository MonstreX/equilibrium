import { isHost, isServer, isWindows, pathsOf } from "./env";
import type { AppState, EnvId } from "./types";

/** A project whose folder is not there yet. */
export interface NewProject {
  env: EnvId;
  /** The folder that is there and gets the new one. */
  place: string;
  /** Name of the new folder, see `isFolderName`. */
  name: string;
  /** Make it a git repository. */
  git: boolean;
  groupId?: string;
}

/** Names of devices: Windows opens these instead of a file, whatever comes after a dot. */
const DEVICE = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(\.|$)/i;

/** Whether a new folder can have this name. Never a way out of the folder it is in. */
export function isFolderName(env: EnvId, name: string): boolean {
  if (name !== name.trim() || !/^(?!\.\.?$)[^/\\\p{Cc}]{1,200}$/u.test(name)) return false;
  // The app reaches the files of WSL through Windows, so they follow its rules, too.
  if (isServer(env) || (isHost(env) && !isWindows(env))) return true;
  return !/[<>:"|?*]|\.$/.test(name) && !DEVICE.test(name);
}

/** The path of a folder in another one. */
export function folderIn(env: EnvId, place: string, name: string): string {
  const { separator } = pathsOf(env);
  const spelled = isWindows(env) ? place.replaceAll("/", separator) : place;
  return `${spelled.replace(/[\\/]+$/, "")}${separator}${name}`;
}

/** The folder around another one: `C:\` around `C:\x`, `/` around `/x`. A server is no folder around its shares. */
function around(env: EnvId, path: string): string | undefined {
  const { separator } = pathsOf(env);
  const outer = path.replace(/[\\/]+$/, "").replace(/[\\/]+[^\\/]*$/, "");
  if (/^[\\/]{2}[^\\/]+$/.test(outer)) return undefined;
  return outer === "" || /^[a-z]:$/i.test(outer) ? outer + separator : outer;
}

/** Where the user keeps projects: where the last one was made, otherwise where the last one of the list is. */
export function usualPlace(env: EnvId, { projects, newPlaces }: Pick<AppState, "projects" | "newPlaces">) {
  const last = projects.findLast((project) => project.env === env);
  return newPlaces[env] ?? (last && around(env, last.path));
}
