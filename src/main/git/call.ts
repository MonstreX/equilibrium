import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import type { RunOptions, RunResult, Vars } from "../env/exec";
import { runIn } from "../env/run";

const READ_MS = 60_000;
/** Only the language of the messages: some of them are read here. Names of files come as they are. */
const LANGUAGE = { LANGUAGE: "en" };
const NAMES = ["-c", "core.quotePath=false"];

/** `diff` would write the index anew after a file has only got another time, whatever the first option says. */
const NO_LOCKS = ["--no-optional-locks", "-c", "diff.autoRefreshIndex=false"];

/**
 * For commands that only read. Does not take the lock of the index: an agent may work with git at the same moment. Goes to
 * the folder itself: if there is none, `wsl.exe` would start it in another one, maybe in another repository.
 */
export function git(
  env: EnvId,
  path: string,
  args: string[],
  options: { timeout?: number; maxBuffer?: number } = {},
): Promise<RunResult> {
  return runIn(env, "git", ["-C", path, ...NO_LOCKS, ...NAMES, ...args], {
    ...{ timeout: READ_MS, ...options },
    vars: LANGUAGE,
  });
}

/**
 * Nobody sees a question of git or ssh, so each of them gets a refusal at once instead of waiting for ever. What answers by
 * itself goes on working: a helper that keeps logins, an agent of ssh, keys without a phrase, windows of other programs.
 */
const NO_QUESTIONS = {
  ...{ GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
  ...{ SSH_ASKPASS: process.env.SSH_ASKPASS || "false", SSH_ASKPASS_REQUIRE: "force" },
};

/**
 * For commands that write, without a limit of time; only `write.ts` may use it. With `login` hooks, filters and logins
 * find what they find in a terminal.
 */
export function gitWriting(
  env: EnvId,
  path: string,
  args: string[],
  { vars, ...options }: Pick<RunOptions, "input" | "started"> & { vars?: Vars; login: boolean },
): Promise<RunResult> {
  return runIn(env, "git", ["-C", path, ...NAMES, ...args], {
    ...{ timeout: 0, ...options },
    vars: { ...LANGUAGE, ...NO_QUESTIONS, ...vars },
  });
}

/** What git or a hook has said is the best word there is. Conflicts stand in the usual output. */
export function failure({ stderr, stdout }: RunResult): Error {
  if (/^spawn git ENOENT|^env: .*git.*No such file/m.test(stderr)) return new Error(t().git.missing);
  // Without a word of the program Node names the whole command instead.
  const said = stderr.startsWith("Command failed:") ? "" : stderr.trim();
  return new Error(said || stdout.trim() || t().git.failed);
}

export async function output(env: EnvId, path: string, args: string[]): Promise<string> {
  const result = await git(env, path, args);
  if (result.code !== 0) throw failure(result);
  return result.stdout;
}

/** Folder with the state of the repository, native to the environment; `null` outside of a repository. */
export async function gitFolder(env: EnvId, path: string): Promise<string | null> {
  const { code, stdout } = await git(env, path, ["rev-parse", "--absolute-git-dir"]);
  return code === 0 ? stdout.trimEnd() : null;
}
