import type { GitPushed } from "@shared/git";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { commitsSince, currentBranch, gitBranches, remotesOf } from "./branches";
import { git } from "./call";
import type { GitWriter, Write } from "./write";

/** What the user can do with a repository. Git itself refuses where something would be lost; its message reaches the user. */

/** Goes to a branch. One that only a server has begins here with its name and follows it. */
export async function gitCheckout(
  writer: GitWriter,
  env: EnvId,
  path: string,
  branch: string,
  remote?: string,
): Promise<void> {
  await writer.run(env, path, async (write) => {
    const { branches } = await gitBranches(env, path);
    const has = (place: string | undefined) => branches.some((one) => one.name === branch && one.remote === place);
    const isHere = has(undefined);
    if (!isHere && !(remote && has(remote))) throw new Error(t().git.noBranch(branch));
    const where = isHere ? [branch] : ["--track", "-c", branch, `refs/remotes/${remote}/${branch}`];
    await write(["switch", "--no-guess", ...where]);
  });
}

/** Git takes `@{-1}` for a name as well and would make something else of it. */
async function isBranchName(env: EnvId, path: string, name: string): Promise<boolean> {
  const { code, stdout } = await git(env, path, ["check-ref-format", "--branch", name]);
  return code === 0 && stdout.trimEnd() === name;
}

/** Begins at the commit that is there now, or `from` another one. */
export async function gitNewBranch(
  writer: GitWriter,
  env: EnvId,
  path: string,
  name: string,
  from?: string,
): Promise<void> {
  await writer.run(env, path, async (write) => {
    if (!(await isBranchName(env, path, name))) throw new Error(t().git.badName(name));
    await write(["switch", "--no-guess", "-c", name, ...(from ? [from] : [])]);
  });
}

export async function gitFetch(writer: GitWriter, env: EnvId, path: string): Promise<void> {
  await writer.run(env, path, async (write) => {
    if ((await remotesOf(env, path)).length === 0) throw new Error(t().git.noRemote);
    await write(["fetch", "--all"], { canStop: true });
  });
}

/**
 * Takes what the followed branch has, if this one has nothing of its own. Two commands and not one: asking the server can be
 * stopped, and the files then change at once.
 */
export async function gitPull(writer: GitWriter, env: EnvId, path: string): Promise<number> {
  return writer.run(env, path, async (write) => {
    const { branch, hash, upstream, from } = await currentBranch(env, path);
    if (!upstream) throw new Error(t().git.noUpstream(branch));
    if (from !== ".") await write(["fetch", from], { canStop: true });
    try {
      await write(["merge", "--ff-only", upstream]);
    } catch (error) {
      const { message } = error as Error;
      if (!/Not possible to fast-forward/.test(message)) throw error;
      throw new Error(t().git.cannotForward(upstream.replace(/^refs\/(remotes|heads)\//, ""), message));
    }
    return commitsSince(env, path, hash);
  });
}

/**
 * Settings may have a Push send submodules along, which nobody has seen, and which fails for a commit without a branch. Git
 * then only looks whether they are on their servers, and names those that are not. The last setting counts, as for git.
 */
async function submodules(env: EnvId, path: string): Promise<string[]> {
  const names = "^(push\\.recursesubmodules|submodule\\.recurse)$";
  const { stdout } = await git(env, path, ["config", "--get-regexp", names]);
  const [name = "", value = "true"] = stdout.trimEnd().split("\n").at(-1)?.split(" ") ?? [];
  const sends = name.startsWith("push") ? /^(on-demand|only)$/ : /^(true|yes|on|1)$/i;
  return name && sends.test(value) ? ["--recurse-submodules=check"] : [];
}

/** Sends exactly this commit, without tags. Gives what the server has said. */
export async function sendBranch(
  write: Write,
  env: EnvId,
  path: string,
  { remote, branch, hash }: GitPushed,
): Promise<string> {
  let told = "";
  const alone = await submodules(env, path);
  try {
    await write(["push", "--no-follow-tags", ...alone, remote, `${hash}:refs/heads/${branch}`], {
      canStop: true,
      told: (text) => {
        told = text;
      },
    });
  } catch (error) {
    const { message } = error as Error;
    throw /\((fetch first|non-fast-forward)\)/.test(message) ? new Error(t().git.pushRefused(message)) : error;
  }
  if ((await currentBranch(env, path)).upstream) return told;
  // The commits are there. That the branch is not followed is no reason to say that they are not.
  const follow = ["branch", `--set-upstream-to=refs/remotes/${remote}/${branch}`, branch];
  await write(follow, { isPlain: true }).catch(() => undefined);
  return told;
}

/** Sends the commit that the user has seen, and nothing else: not the tags, and no newer commit. */
export async function gitPush(writer: GitWriter, env: EnvId, path: string, what: GitPushed): Promise<void> {
  const { remote, branch, hash } = what;
  await writer.run(env, path, async (write) => {
    const [current, remotes] = await Promise.all([currentBranch(env, path), remotesOf(env, path)]);
    if (!remotes.includes(remote)) throw new Error(t().git.noRemote);
    // An agent may have committed since.
    if (current.branch !== branch || current.hash !== hash) throw new Error(t().git.moved);
    await sendBranch(write, env, path, what);
  });
}
