import type { GitBranch, GitBranches, GitToPush } from "@shared/git";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { failure, git, output } from "./call";
import { gitLog } from "./git";

const LOCAL = "refs/heads/";
const REMOTE = "refs/remotes/";
const STASH = "refs/stash";
/** More of them nobody reads before a Push; their number is told. */
const MOST_SHOWN = 200;

const fields = (...names: string[]) => `--format=${names.map((name) => `%(${name})`).join("%00")}`;
const linesOf = (text: string) => text.split("\n").filter(Boolean);

export const remotesOf = async (env: EnvId, path: string): Promise<string[]> =>
  linesOf(await output(env, path, ["remote"]));

/** Reads lines with the mark of the current branch, the full name, the name a mere pointer such as `origin/HEAD` stands for, and the commit. */
export function parseBranches(text: string, remotes: string[]): GitBranch[] {
  // The name of a server may have a slash as well, and one may begin with that of another.
  const servers = remotes.toSorted((one, other) => other.length - one.length);
  return linesOf(text).flatMap((line): GitBranch[] => {
    const [mark, ref, pointsTo, hash] = line.split("\0");
    if (ref.startsWith(LOCAL)) return [{ name: ref.slice(LOCAL.length), hash, ...(mark === "*" && { current: true }) }];
    if (ref === STASH) return [];
    const name = ref.slice(REMOTE.length);
    const remote = servers.find((server) => name.startsWith(`${server}/`));
    return remote && !pointsTo ? [{ name: name.slice(remote.length + 1), hash, remote }] : [];
  });
}

/** The branches of this computer and, as of the last Fetch, those of the servers. */
export async function gitBranches(env: EnvId, path: string): Promise<GitBranches> {
  const [list, remotes] = await Promise.all([
    output(env, path, ["for-each-ref", fields("HEAD", "refname", "symref", "objectname"), LOCAL, REMOTE, STASH]),
    remotesOf(env, path),
  ]);
  const hasStash = list.includes(`\0${STASH}\0`);
  return { branches: parseBranches(list, remotes), remotes, ...(hasStash && { hasStash }) };
}

/** The branch the user is on, with what it follows. */
export interface Current {
  branch: string;
  hash: string;
  /** In full; empty if it follows none. */
  upstream: string;
  /** Where that is: a server, or `.` for this repository. */
  from: string;
  /** Its name there, in full. */
  there: string;
  /** Where a Push goes by the settings of the user. Git names one also if there is none. */
  pushesTo: string;
}

export async function currentBranch(env: EnvId, path: string): Promise<Current> {
  const head = await git(env, path, ["symbolic-ref", "--quiet", "HEAD"]);
  const ref = head.stdout.trimEnd();
  if (head.code !== 0 || !ref.startsWith(LOCAL)) throw new Error(t().git.notOnBranch);
  const names = ["objectname", "upstream", "upstream:remotename", "upstream:remoteref", "push:remotename"];
  const [line] = linesOf(await output(env, path, ["for-each-ref", fields(...names), ref]));
  const branch = ref.slice(LOCAL.length);
  if (!line) throw new Error(t().git.noCommits(branch));
  const [hash, upstream, from, there, pushesTo] = line.split("\0");
  return { branch, hash, upstream, from, there, pushesTo };
}

/** How many commits are in a range. */
export const numberOf = async (env: EnvId, path: string, range: string[]) =>
  Number(await output(env, path, ["rev-list", "--count", ...range, "--"]));

/** The number of a commit; nothing if there is none of this name. */
export async function commitOf(env: EnvId, path: string, ref: string): Promise<string | undefined> {
  const result = await git(env, path, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  // 1 is the plain no; anything else is a trouble of the repository.
  if (result.code > 1) throw failure(result);
  return result.code === 0 ? result.stdout.trimEnd() : undefined;
}

/**
 * Where the branch goes and what the server does not have of it. It always goes to one of its own name, as git does it: a
 * branch that was begun from `origin/main` follows that one, and its commits have no place there.
 */
export async function gitToPush(env: EnvId, path: string): Promise<GitToPush> {
  const [current, remotes] = await Promise.all([currentBranch(env, path), remotesOf(env, path)]);
  const { branch, hash, upstream, from, there, pushesTo } = current;
  const remote = [pushesTo, from, "origin", ...remotes].find((name) => remotes.includes(name));
  if (!remote) throw new Error(t().git.noRemote);
  const isSame = from === remote && there === `${LOCAL}${branch}`;
  const known = await commitOf(env, path, isSame ? upstream : `${REMOTE}${remote}/${branch}`);
  const range = known ? [`${known}..${hash}`] : [hash, "--not", `--remotes=${remote}`];
  const [commits, total, behind] = await Promise.all([
    gitLog(env, path, MOST_SHOWN, range),
    numberOf(env, path, range),
    known ? numberOf(env, path, [`${hash}..${known}`]) : 0,
  ]);
  return { remote, branch, hash, commits, total, isNew: !known, behind, ...(known && { sent: known }) };
}

/** How many commits have come since `before`; it was empty if there was none. */
export const commitsSince = (env: EnvId, path: string, before: string): Promise<number> =>
  numberOf(env, path, [before ? `${before}..HEAD` : "HEAD"]);
