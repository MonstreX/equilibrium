import type { GitCommitDetails, GitHistory, GitHistoryCommit, GitHistoryQuery, GitRef } from "@shared/git";
import type { EnvId } from "@shared/types";
import { commitOf, remotesOf } from "./branches";
import { output } from "./call";
import { commitFiles } from "./commit-files";

/** The commits with the lines between them, the search in all of them, and one of them as a whole. */

const PLAIN = ["--no-show-signature", "--encoding=UTF-8"];
const BETWEEN = "\u001f";
const fields = (...names: string[]) => `--format=${names.join("%x1f")}`;
/** Nobody has more of them in sight; whether an older one was sent is not marked then. */
const MOST_LOCAL = 20_000;

/** Reads `%D` with full names: `HEAD -> refs/heads/main, tag: refs/tags/v1, refs/remotes/origin/main`. */
export function parseRefs(text: string): GitRef[] {
  return text.split(", ").flatMap((entry): GitRef[] => {
    const [, arrow, name] = entry.match(/^(HEAD -> |tag: )?(.*)$/) ?? [];
    if (name === "HEAD") return [{ kind: "head", name }];
    const [, place, short] = name.match(/^refs\/(heads|remotes|tags)\/(.+)$/) ?? [];
    if (place === "heads") return [{ kind: "branch", name: short, ...(arrow && { isCurrent: true }) }];
    if (place === "tags") return [{ kind: "tag", name: short }];
    // `origin/HEAD` only points to one of the others.
    return place === "remotes" && !short.endsWith("/HEAD") ? [{ kind: "remote", name: short }] : [];
  });
}

export function parseHistory(text: string): GitHistoryCommit[] {
  return text
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [hash, parents, refs, author, date, ...subject] = record.split(BETWEEN);
      return {
        ...{ hash, author, date: Number(date) * 1000, subject: subject.join(BETWEEN) },
        ...{ parents: parents.split(" ").filter(Boolean), refs: parseRefs(refs) },
      };
    });
}

async function read(env: EnvId, path: string, args: string[]): Promise<GitHistoryCommit[]> {
  const format = ["-z", ...PLAIN, "--decorate=full", fields("%H", "%P", "%D", "%an", "%at", "%s")];
  return parseHistory(await output(env, path, ["log", ...format, ...args, "--"]));
}

/** Git knows large and small letters only of English in some systems, so other words are looked for in each form. */
export function formsOf(words: string): string[] {
  const isEnglish = [...words].every((letter) => letter.charCodeAt(0) < 128);
  if (isEnglish) return [words];
  const small = words.toLowerCase();
  return [...new Set([words, small, words.toUpperCase(), small.charAt(0).toUpperCase() + small.slice(1)])];
}

/** Commits with these words in the message or in the name of the author, and the one whose number begins so. */
async function search(env: EnvId, path: string, words: string, count: number, tips: string[]) {
  const limits = ["--fixed-strings", "--regexp-ignore-case", `--max-count=${count}`];
  const where = (option: string) =>
    read(env, path, [...limits, ...formsOf(words).map((form) => option + form), ...tips]);
  const isNumber = /^[0-9a-f]{4,64}$/i.test(words);
  const named = isNumber ? await commitOf(env, path, words.toLowerCase()) : undefined;
  const lists = await Promise.all([
    named ? read(env, path, ["--max-count=1", named]) : [],
    where("--grep="),
    where("--author="),
  ]);
  const found = new Map(lists.flat().map((commit) => [commit.hash, commit]));
  return [...found.values()].sort((one, other) => other.date - one.date);
}

/** The commits that are on no server; of a repository without a server nothing is to be told. */
async function localOnes(env: EnvId, path: string, tips: string[]): Promise<Set<string>> {
  if ((await remotesOf(env, path)).length === 0) return new Set();
  const list = ["rev-list", `--max-count=${MOST_LOCAL}`, ...tips, "--not", "--remotes", "--"];
  return new Set((await output(env, path, list)).split("\n"));
}

/** The newest commits of the current branch or of all, at most `count` of them. */
export async function gitHistory(
  env: EnvId,
  path: string,
  { count, isAll, words }: GitHistoryQuery,
): Promise<GitHistory> {
  const head = await commitOf(env, path, "HEAD");
  const tips = [...(head ? ["HEAD"] : []), ...(isAll ? ["--branches", "--remotes", "--tags"] : [])];
  if (tips.length === 0) return { commits: [], hasMore: false };
  const [commits, local] = await Promise.all([
    words
      ? search(env, path, words, count + 1, tips)
      : read(env, path, ["--topo-order", `--max-count=${count + 1}`, ...tips]),
    localOnes(env, path, tips),
  ]);
  return {
    commits: commits
      .slice(0, count)
      .map((commit) => (local.has(commit.hash) ? { ...commit, isLocal: true as const } : commit)),
    hasMore: commits.length > count,
  };
}

/** A commit with its whole message and its files. */
export async function gitCommitDetails(env: EnvId, path: string, hash: string): Promise<GitCommitDetails> {
  const [text, files] = await Promise.all([
    output(env, path, ["log", "--max-count=1", ...PLAIN, fields("%H", "%an", "%ae", "%at", "%B"), hash, "--"]),
    commitFiles(env, path, hash),
  ]);
  const [full, author, mail, date, ...message] = text.split(BETWEEN);
  return {
    ...{ hash: full, author, mail, date: Number(date) * 1000 },
    ...{ message: message.join(BETWEEN).trimEnd(), files },
  };
}
