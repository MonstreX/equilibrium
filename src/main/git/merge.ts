import type { GitMerged } from "@shared/git";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { commitOf, gitBranches } from "./branches";
import { git } from "./call";
import type { GitWriter } from "./write";

/** Bringing two branches together, and changes that are laid aside. */

const isMerging = async (env: EnvId, path: string) => (await commitOf(env, path, "MERGE_HEAD")) !== undefined;

/** The short name of a branch, as git takes it into its message; the whole one if the short one means something else. */
async function nameOf(env: EnvId, path: string, short: string, ref: string): Promise<string> {
  const { stdout } = await git(env, path, ["rev-parse", "--verify", "--quiet", "--symbolic-full-name", short]);
  return stdout.trim() === ref ? short : ref;
}

/** Brings the commits of another branch into the current one. Files that both have changed wait for the user then. */
export async function gitMerge(
  writer: GitWriter,
  env: EnvId,
  path: string,
  branch: string,
  remote?: string,
): Promise<GitMerged> {
  const { branches } = await gitBranches(env, path);
  const wanted = branches.find((one) => one.name === branch && one.remote === remote);
  if (!wanted) throw new Error(t().git.noBranch(branch));
  const short = remote ? `${remote}/${branch}` : branch;
  const name = await nameOf(env, path, short, `refs/${remote ? "remotes" : "heads"}/${short}`);
  return writer.run(env, path, async (write) => {
    const before = await commitOf(env, path, "HEAD");
    const wasMerging = await isMerging(env, path);
    try {
      await write(["merge", "--no-edit", name]);
    } catch (error) {
      if (!wasMerging && (await isMerging(env, path))) return "conflicts";
      throw error;
    }
    return (await commitOf(env, path, "HEAD")) === before ? "nothing" : "merged";
  });
}

/** Everything is as it was before the merge. */
export async function gitAbortMerge(writer: GitWriter, env: EnvId, path: string): Promise<void> {
  await writer.run(env, path, (write) => write(["merge", "--abort"]));
}

/** Takes all changes out of the files and keeps them, new files too. Tells whether there were any. */
export async function gitStash(writer: GitWriter, env: EnvId, path: string, message: string): Promise<boolean> {
  return writer.run(env, path, async (write) => {
    const before = await commitOf(env, path, "refs/stash");
    await write(["stash", "push", "--include-untracked", ...(message ? ["--message", message] : [])]);
    return (await commitOf(env, path, "refs/stash")) !== before;
  });
}

/** Puts the newest ones back. Git lets go of them only when all of it went well. */
export async function gitStashPop(writer: GitWriter, env: EnvId, path: string): Promise<void> {
  await writer.run(env, path, async (write) => {
    if (!(await commitOf(env, path, "refs/stash"))) throw new Error(t().git.noStash);
    try {
      await write(["stash", "pop"]);
    } catch (error) {
      throw new Error(t().git.stashKept((error as Error).message));
    }
  });
}
