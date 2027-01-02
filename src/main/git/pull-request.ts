import type { GitDiff, GitFileChange } from "@shared/git";
import type { GitPullSent, GitPullWanted, GitPullWay, GitToPull } from "@shared/pull-request";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { sendBranch } from "./actions";
import { commitOf, currentBranch, gitBranches, gitToPush, numberOf } from "./branches";
import { git, output } from "./call";
import { parseNames, parseNumbers } from "./commit-files";
import { createPull, pullPage, pullWay, type Repo, repoOf } from "./gh";
import { gitLog, gitStatus, PLAIN, readDiff } from "./git";
import type { GitWriter, Write } from "./write";

/** A pull request: everything is shown first, and only what was shown is sent. */

const MOST_COMMITS = 200;
/** Names of files that are not committed; nobody reads more. */
const MOST_NAMES = 50;
const USUAL = ["main", "master", "develop", "trunk"];

/** The branch where the pull requests of a server usually go. */
async function mainOf(env: EnvId, path: string, remote: string, names: string[]): Promise<string | undefined> {
  const prefix = `refs/remotes/${remote}/`;
  const { code, stdout } = await git(env, path, ["symbolic-ref", "--quiet", `${prefix}HEAD`]);
  const told = code === 0 ? stdout.trimEnd().slice(prefix.length) : undefined;
  return [told, ...USUAL].find((name) => name !== undefined && names.includes(name));
}

/** What the branch has changed since it left the other one. */
const since = (base: string, hash: string) => `${base}...${hash}`;

async function filesOf(env: EnvId, path: string, range: string): Promise<GitFileChange[]> {
  const diff = ["diff", ...PLAIN, "-z", range];
  const [names, numbers] = await Promise.all([
    output(env, path, [...diff, "--name-status", "--"]),
    output(env, path, [...diff, "--numstat", "--"]),
  ]);
  const lines = parseNumbers(numbers);
  return parseNames(names).map((file) => {
    const own = lines.get(file.path);
    return own ? { ...file, lines: own } : file;
  });
}

/** Everything a pull request of the current branch into `wanted` would have. */
export async function gitToPull(env: EnvId, path: string, wanted?: string): Promise<GitToPull> {
  const [push, { branches }, { changes }] = await Promise.all([
    gitToPush(env, path),
    gitBranches(env, path),
    gitStatus(env, path),
  ]);
  const { remote, branch, hash, behind } = push;
  const there = branches.filter((one) => one.remote === remote);
  const names = there.map(({ name }) => name);
  const main = await mainOf(env, path, remote, names);
  const bases = names.filter((name) => name !== branch);
  const base = [wanted, main, ...USUAL, ...bases].find((name) => name !== undefined && bases.includes(name));
  const baseHash = there.find(({ name }) => name === base)?.hash;
  if (!base || !baseHash) throw new Error(t().git.noBase);
  const upTo = async (end: string) => {
    const range = [`${baseHash}..${end}`];
    const [commits, total, files] = await Promise.all([
      gitLog(env, path, MOST_COMMITS, range),
      numberOf(env, path, range),
      filesOf(env, path, since(baseHash, end)),
    ]);
    return { commits, total, files };
  };
  const { sent } = push;
  const [{ commits, total, files }, onServer, unsentOnes] = await Promise.all([
    upTo(hash),
    sent && sent !== hash ? upTo(sent) : undefined,
    output(env, path, ["rev-list", `--max-count=${MOST_COMMITS}`, hash, "--not", `--remotes=${remote}`, "--"]),
  ]);
  const local = new Set(unsentOnes.split("\n"));
  return {
    ...{ remote, branch, hash, unsent: push.total, behind, ...(sent && { sent }) },
    ...{ bases, base, baseHash, ...(main === branch && { isMain: true as const }) },
    commits: commits.map((one) => (local.has(one.hash) ? { ...one, isLocal: true as const } : one)),
    ...{ total, files, ...(onServer && { onServer }) },
    uncommitted: changes.slice(0, MOST_NAMES).map((change) => change.path),
  };
}

/** The difference of one file, for the same two commits that were shown. */
export async function gitPullDiff(
  env: EnvId,
  path: string,
  base: string,
  hash: string,
  file: string,
): Promise<GitDiff> {
  const range = since(base, hash);
  const own = (await filesOf(env, path, range)).find((change) => change.path === file);
  const names = [file, ...(own?.oldPath ? [own.oldPath] : [])].map((name) => `:(top,literal)${name}`);
  return { ...(await readDiff(env, path, ["diff", ...PLAIN, range, "--", ...names])), hidden: 0 };
}

const repoAt = async (env: EnvId, path: string, remote: string): Promise<Repo | undefined> =>
  repoOf((await output(env, path, ["remote", "get-url", remote])).trim());

export async function gitPullWay(env: EnvId, path: string, remote: string, branch: string): Promise<GitPullWay> {
  return pullWay(env, await repoAt(env, path, remote), branch);
}

type Shown = GitPullWanted["shown"];

/** Whether everything still is as the user has seen it. */
async function isAsShown(env: EnvId, path: string, shown: Shown): Promise<boolean> {
  const { remote, branch, hash, sent, base, baseHash } = shown;
  const [now, sentNow, baseNow] = await Promise.all([
    currentBranch(env, path),
    commitOf(env, path, `refs/remotes/${remote}/${branch}`),
    commitOf(env, path, `refs/remotes/${remote}/${base}`),
  ]);
  return now.branch === branch && now.hash === hash && sentNow === sent && baseNow === baseHash;
}

/** A pull request has what the server has, and somebody may have sent more to it. Asks where a Push would go. */
async function checkServer(write: Write, env: EnvId, path: string, { remote, branch, sent }: Shown): Promise<void> {
  const ref = `refs/heads/${branch}`;
  const place = (await output(env, path, ["remote", "get-url", "--push", remote])).trim();
  const told = await write(["ls-remote", "--", place, ref], { canStop: true });
  if (!sent || !told.split("\n").includes(`${sent}\t${ref}`)) throw new Error(t().git.serverMoved);
}

/** The address a server has printed after a Push; only one of its own pages counts. */
export function pageIn(told: string, host: string | undefined): string | undefined {
  const urls = [...told.matchAll(/^remote:.*?(https:\/\/\S+)/gm)].map(([, url]) => url);
  return urls.find((url) => URL.canParse(url) && new URL(url).host === host);
}

/** Sends the commits, makes the pull request, or both: exactly as it was shown, or not at all. */
export async function gitSendPull(
  writer: GitWriter,
  env: EnvId,
  path: string,
  { how, way, shown, title, text, isDraft }: GitPullWanted,
): Promise<GitPullSent> {
  const { remote, branch, hash, base } = shown;
  let repo: Repo | undefined;
  let told = "";
  const isSent = await writer.run(env, path, async (write) => {
    repo = await repoAt(env, path, remote);
    if (!(await isAsShown(env, path, shown))) return false;
    if (how === "request") await checkServer(write, env, path, shown);
    else told = await sendBranch(write, env, path, { remote, branch, hash });
    return true;
  });
  if (!isSent) return { kind: "moved" };
  if (how === "push") return { kind: "pushed" };
  const words = { branch, base, title: title.replace(/\s+/g, " ").trim(), text };
  if (way === "server" || !repo) {
    const url = pageIn(told, repo?.host);
    return url ? { kind: "page", url, hasText: false } : { kind: "pushed" };
  }
  if (way === "page") return { kind: "page", ...pullPage({ repo, ...words }) };
  try {
    return { kind: "created", url: await createPull(env, { repo, ...words, isDraft }) };
  } catch (error) {
    const { message } = error as Error;
    throw new Error(how === "both" ? t().git.pullAfterPush(message) : t().git.pullFailed(message));
  }
}
