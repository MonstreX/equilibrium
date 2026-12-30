import { join } from "node:path";
import { shellEnv } from "@shared/accounts";
import { distroOf, isHost, isWindows } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId, Project, ShellInfo, TerminalTab } from "@shared/types";
import { isFolder } from "../env/folders";
import { host, type Launch } from "../env/host";
import { locate } from "../env/locate";
import { START_LOGIN_SHELL } from "../env/login-shell";
import { hostPath, joinEnv, normalizePath, shellPath, windowsToWsl } from "../env/paths";
import { listDistros } from "../env/run";

export interface Place {
  env: EnvId;
  /** Native to `env`. */
  path: string;
}

export async function listShells(hiddenDistros: string[]): Promise<ShellInfo[]> {
  const [shells, distros] = await Promise.all([host.shells(), listDistros()]);
  for (const distro of distros) {
    if (!hiddenDistros.includes(distro)) shells.push({ id: `wsl:${distro}`, name: distro, env: `wsl:${distro}` });
  }
  return shells;
}

/** Whether this may be the current folder of the shell; a remote system behind it may name folders of its own. */
export function isOwnFolder(shell: string, folder: string): boolean {
  return isWindows(shellEnv(shell)) ? /^([a-z]:\\|\\\\)/i.test(folder) : folder.startsWith("/");
}

export type Home = Place & Partial<Pick<Project, "commands">>;

const WINDOWS_PATH = /^([a-z]:[\\/]|\\\\)/i;

/** The place a user means by a path: a full one of Windows or Linux, or one inside of the project. */
export function placeOf(shell: string, written: string, project: Place): Place {
  if (WINDOWS_PATH.test(written)) return locate(normalizePath("win", written));
  if (written.startsWith("/")) {
    const env = [shellEnv(shell), project.env].find((one) => !isWindows(one));
    if (env) return { env, path: normalizePath(env, written) };
    const path = shellPath("win", written);
    if (WINDOWS_PATH.test(path)) return { env: "win", path: normalizePath("win", path) };
  }
  return { env: project.env, path: joinEnv(project.env, project.path, written) };
}

/** The folder a saved command was given, `undefined` if it has none. */
async function commandPlace({ shell, commandId }: TerminalTab, project: Home): Promise<Place | undefined> {
  const cwd = project.commands?.find(({ id }) => id === commandId)?.cwd;
  if (!cwd) return undefined;
  const place = placeOf(shell, cwd, project);
  if (!(await isFolder(place.env, place.path))) throw new Error(t().shell.commandFolderGone(cwd));
  return place;
}

/** A shell starts where it was the last time, and an agent where its conversation belongs. */
export async function startPlace(tab: TerminalTab, project: Home): Promise<Place> {
  const { shell, agent, cwd, running, commandId } = tab;
  if (commandId) return (await commandPlace(tab, project)) ?? { env: project.env, path: project.path };
  const env = shellEnv(shell);
  const last = running?.cwd ?? (agent ? undefined : cwd);
  return last && (await isFolder(env, last)) ? { env, path: last } : { env: project.env, path: project.path };
}

/** A Windows path as a WSL system sees it, or null if the system cannot reach it. */
function reachableInDistro(distro: string, windowsPath: string): string | null {
  const place = locate(windowsPath);
  if (!isHost(place.env)) return distroOf(place.env)?.toLowerCase() === distro.toLowerCase() ? place.path : null;
  return windowsPath.startsWith("\\\\") ? null : windowsToWsl(windowsPath);
}

/** A Windows path as programs in `shell` understand it. */
export function pathForShell(shell: string, windowsPath: string): string {
  const distro = distroOf(shellEnv(shell));
  if (distro) {
    const path = reachableInDistro(distro, windowsPath);
    if (path === null) throw new Error(t().shell.fileOutOfReach(distro, windowsPath));
    return path;
  }
  // bash takes a backslash for an escape character.
  return shell === "gitbash" ? windowsPath.replaceAll("\\", "/") : windowsPath;
}

function launchInWsl(distro: string, { env, path }: Place, scripts: string, forAgent: boolean): Launch {
  const folder = env === `wsl:${distro}` ? path : reachableInDistro(distro, hostPath(env, path));
  const notice = folder === null ? t().shell.folderOutOfReach(distro, path) : "";
  const script = windowsToWsl(join(scripts, "ade.bash"));
  return {
    file: "wsl.exe",
    args: [
      "-d",
      distro,
      "--cd",
      folder ?? "~",
      "--exec",
      "sh",
      "-c",
      START_LOGIN_SHELL,
      script,
      notice,
      forAgent ? "agent" : "",
      t().shell.accountInside,
    ],
    cwd: host.home(),
  };
}

/** Command line that starts `shell` in the project's folder with the scripts from `scripts`. */
export async function launchShell(shell: string, place: Place, scripts: string, forAgent = false): Promise<Launch> {
  const distro = distroOf(shellEnv(shell));
  if (distro) return launchInWsl(distro, place, scripts, forAgent);
  return host.launch(shell, hostPath(place.env, place.path), scripts, forAgent);
}
