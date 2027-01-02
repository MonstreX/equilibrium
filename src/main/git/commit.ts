import type { GitLastCommit } from "@shared/git";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { failure, git, output } from "./call";
import { gitStatus } from "./git";
import type { GitWriter } from "./write";

/** What goes into the next commit, and the commit itself. */

/** Names end with a zero sign: everything else may stand in one. */
const listed = (names: string[]) => names.map((name) => `${name}\0`).join("");

/** Takes files into the next commit as they are now, or out of it. The files themselves stay as they are. */
export async function gitStage(
  writer: GitWriter,
  env: EnvId,
  path: string,
  files: string[],
  isOn: boolean,
): Promise<void> {
  await writer.run(env, path, async (write) => {
    // A filter, such as the one for large files, is a program of its own.
    const [{ changes }, filters] = await Promise.all([
      gitStatus(env, path),
      git(env, path, ["config", "--get-regexp", "^filter\\."]),
    ]);
    const wanted = new Set(files);
    const own = new Set(changes.map((change) => change.path));
    const names = changes
      .filter((change) => wanted.has(change.path))
      .flatMap((change) => {
        // A renamed file is two: one gone and one new. A copy leaves its source alone, and so does a new file of the old name.
        const { oldPath } = change;
        const withOld = oldPath !== undefined && change.status !== "C" && !(isOn && own.has(oldPath));
        return withOld ? [change.path, oldPath] : [change.path];
      })
      // A repository inside of this one.
      .map((name) => name.replace(/\/$/, ""));
    if (names.length === 0) return;
    // Unlike `add` it takes the names as they are, also those of files that are nowhere any more.
    const add = ["update-index", "--add", "--remove", "--replace", "-z", "--stdin"];
    // Unlike `restore --staged` it also works before the first commit.
    const reset = ["--literal-pathspecs", "reset", "-q", "--pathspec-from-file=-", "--pathspec-file-nul"];
    await write(isOn ? add : reset, { input: listed(names), isPlain: filters.stdout === "" });
  });
}

/** The last commit of the branch; `null` before the first one. */
export async function gitLastCommit(env: EnvId, path: string): Promise<GitLastCommit | null> {
  const format = ["--no-show-signature", "--encoding=UTF-8", "--format=%H%x00%P%x00%B"];
  const log = await git(env, path, ["log", "-1", ...format, "--"]);
  if (/does not have any commits yet/.test(log.stderr)) return null;
  if (log.code !== 0) throw failure(log);
  const [hash, parents, message] = log.stdout.split("\0");
  const own = await output(env, path, ["rev-list", "--max-count=1", hash, "--not", "--remotes", "--"]);
  return {
    ...{ hash, message: message.trimEnd() },
    ...{ isOnServer: own === "", parents: parents.split(" ").filter(Boolean).length },
  };
}

/** Refuses unless it is still the last commit and nobody else has it. */
async function ownCommit(env: EnvId, path: string, hash: string): Promise<GitLastCommit> {
  const last = await gitLastCommit(env, path);
  if (last?.hash !== hash) throw new Error(t().git.moved);
  if (last.isOnServer) throw new Error(t().git.onServer);
  return last;
}

/** Takes the last commit back. The files stay as they are, and what was in it is ticked. */
export async function gitUndoCommit(writer: GitWriter, env: EnvId, path: string, hash: string): Promise<void> {
  await writer.run(env, path, async (write) => {
    const { parents } = await ownCommit(env, path, hash);
    if (parents !== 1) throw new Error(t().git.cannotUndo);
    await write(["reset", "--soft", `${hash}~1`], { isPlain: true });
  });
}

/** Everything that is ticked, whoever has ticked it. With `amends` it takes the place of this commit, if nobody else has it. */
export async function gitCommit(
  writer: GitWriter,
  env: EnvId,
  path: string,
  message: string,
  amends?: string,
): Promise<void> {
  await writer.run(env, path, async (write) => {
    if (amends) await ownCommit(env, path, amends);
    // A line with `#` is no remark in what the user has typed, but it is one in the words of git for a merge.
    const words = message.trim() ? ["--cleanup=whitespace", "-F", "-"] : ["--cleanup=strip", "--no-edit"];
    const args = ["commit", ...(amends ? ["--amend"] : []), ...words];
    await write(args, { input: message, canStop: true });
  });
}
