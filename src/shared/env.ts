import type { EnvId } from "./types";

/**
 * An environment is the computer itself or a system of WSL inside of it (ADR-0010). Whoever needs to know something about
 * it asks here for what they mean, and does not compare the name.
 */

/** The name of the system of WSL, or nothing if the environment is the computer the app runs on. */
export function distroOf(env: EnvId): string | null {
  return env.startsWith("wsl:") ? env.slice("wsl:".length) : null;
}

/** Files and programs are reached directly, and looking at them wakes no other system. */
export const isHost = (env: EnvId): boolean => distroOf(env) === null;

/** The shells and programs there are those of Windows, and so are the paths they take and print: `C:\\x`, not `/x`. */
export const isWindows = (env: EnvId): boolean => env === "win";

/** For names of files in the same environment. */
interface PathRules {
  separator: "\\" | "/";
  /** The case of the letters does not matter. */
  anyCase: boolean;
}

const WINDOWS: PathRules = { separator: "\\", anyCase: true };
const LINUX: PathRules = { separator: "/", anyCase: false };

export const pathsOf = (env: EnvId): PathRules => (isWindows(env) ? WINDOWS : LINUX);

/** One spelling for names that mean the same file. */
export const inOneCase = (env: EnvId, path: string): string => (pathsOf(env).anyCase ? path.toLowerCase() : path);

/** The shell of a project whose user has not chosen another one. */
export const usualShell = (env: EnvId): string => (isWindows(env) ? "powershell" : env);

/** The shells of Linux besides the usual one, which is named like its environment. */
export const LINUX_SHELLS = ["bash", "zsh", "fish", "ksh"];
