import { posix, win32 } from "node:path";
import { distroOf, inOneCase, isServer, isWindows, pathsOf } from "@shared/env";
import { powershellQuote } from "@shared/quote";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";

const rulesOf = (env: EnvId) => (isWindows(env) ? win32 : posix);

/** `E:\dev\x` → `/mnt/e/dev/x`; a `\\wsl.localhost\Distro\…` path → its path inside the distro. */
export function windowsToWsl(path: string): string {
  const unc = path.match(/^\\\\wsl(?:\.localhost|\$)\\[^\\]+(.*)$/i);
  if (unc) return unc[1].replaceAll("\\", "/") || "/";
  const drive = path.match(/^([a-z]):(.*)$/i);
  if (!drive) return path.replaceAll("\\", "/");
  return `/mnt/${drive[1].toLowerCase()}${drive[2].replaceAll("\\", "/")}`.replace(/\/$/, "");
}

/** A path inside a distro → a path Windows programs can open. */
export function wslToWindows(distro: string, path: string): string {
  const mount = path.match(/^\/mnt\/([a-z])(\/.*)?$/);
  if (mount) return `${mount[1].toUpperCase()}:${(mount[2] ?? "/").replaceAll("/", "\\")}`;
  return `\\\\wsl.localhost\\${distro}${path.replaceAll("/", "\\")}`;
}

/** Path native to `env` → path the main process can use with `fs`. On a server there is none, and here may be the same one. */
export function hostPath(env: EnvId, path: string): string {
  if (isServer(env)) throw new Error(t().machines.wrongComputer);
  const distro = distroOf(env);
  return distro ? wslToWindows(distro, path) : path;
}

/** What Windows answers instead of describing a link that was made by Linux. */
export const isLinuxLink = (error: NodeJS.ErrnoException): boolean => error.code === "EISDIR";

/** Windows path → path native to `env`. */
export function envPath(env: EnvId, windowsPath: string): string {
  return isWindows(env) ? windowsPath : windowsToWsl(windowsPath);
}

export function joinEnv(env: EnvId, base: string, ...parts: string[]): string {
  const { separator } = pathsOf(env);
  return [base.replace(/[\\/]+$/, ""), ...parts.map((p) => p.replace(/[\\/]+/g, separator))].join(separator);
}

/** One spelling for a folder, without `.`, `..` and repeated separators. */
export function normalizePath(env: EnvId, path: string): string {
  return rulesOf(env).normalize(path);
}

/** To compare folders: Windows does not care how the letters are written. */
export function spelled(env: EnvId, path: string): string {
  const clear = normalizePath(env, path).replace(/(?<=[^:\\/])[\\/]+$/, "");
  return inOneCase(env, clear);
}

export function isAbsolute(env: EnvId, path: string): boolean {
  return rulesOf(env).isAbsolute(path);
}

/** A path printed by any shell of a tab → the spelling of the project's environment: `/c/x` and `/mnt/c/x` are `C:\\x`. */
export function shellPath(env: EnvId, printed: string): string {
  if (!isWindows(env)) return /^([a-z]:[\\/]|\\\\wsl)/i.test(printed) ? windowsToWsl(printed) : printed;
  const drive = printed.match(/^\/(?:mnt\/)?([a-z])\/(.*)$/);
  return drive ? `${drive[1].toUpperCase()}:\\${drive[2].replaceAll("/", "\\")}` : printed;
}

export function baseName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

const LONGEST_KEY = 200;

/** Folder name Claude Code uses for a project's conversations; it shortens long ones in this way. */
export function claudeProjectKey(path: string): string {
  const key = path.replace(/[^a-zA-Z0-9]/g, "-");
  if (key.length <= LONGEST_KEY) return key;
  let hash = 0;
  for (let index = 0; index < path.length; index++) hash = (Math.imul(hash, 31) + path.charCodeAt(index)) | 0;
  return `${key.slice(0, LONGEST_KEY)}-${Math.abs(hash).toString(36)}`;
}

/** PowerShell command that runs a script as text, so the user's execution policy stays as it is. */
export function loadScript(file: string): string {
  return `. ([scriptblock]::Create([IO.File]::ReadAllText(${powershellQuote(file)})))`;
}
