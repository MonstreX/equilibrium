import { t } from "@shared/texts";
import type { EnvId, GitCommit, GitDiff, GitFileChange, GitStatus } from "@shared/types";
import type { RunResult } from "../env/exec";
import { runIn } from "../env/run";
import { freshDiff } from "./fresh";

const READ_MS = 60_000;
/** A longer diff is of no use to a reader and would only stop the window. */
const MAX_DIFF = 2_000_000;
/** What git compares with before the first commit. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/** Only text comes out, whatever the user's settings say; the programs named there are not started. */
const PLAIN = ["--no-color", "--no-ext-diff", "--no-textconv", "-M", "--src-prefix=a/", "--dst-prefix=b/"];

/** `diff` would write the index anew after a file has only got another time, whatever the first option says. */
const NO_LOCKS = ["--no-optional-locks", "-c", "diff.autoRefreshIndex=false"];

/**
 * Does not take the lock of the index: an agent may work with git at the same moment. Goes to the folder itself:
 * if there is none, `wsl.exe` would start it in another one, maybe in another repository.
 */
function git(
  env: EnvId,
  path: string,
  args: string[],
  options: { timeout?: number; maxBuffer?: number } = {},
): Promise<RunResult> {
  return runIn(env, "git", ["-C", path, ...NO_LOCKS, "-c", "core.quotePath=false", ...args], {
    ...{ timeout: READ_MS, ...options },
    // Only the language of the messages: `gitStatus` reads one of them.
    vars: { LANGUAGE: "en" },
  });
}

function failure({ stderr }: RunResult): Error {
  if (/^spawn git ENOENT|^env: .*git.*No such file/m.test(stderr)) {
    return new Error(t().git.missing);
  }
  return new Error(stderr.trim() || t().git.failed);
}

async function output(env: EnvId, path: string, args: string[]): Promise<string> {
  const result = await git(env, path, args);
  if (result.code !== 0) throw failure(result);
  return result.stdout;
}

/** The staged state counts first, but whether a file is there or deleted is decided by the one on the disk. */
function letterOf([staged, disk]: string): string {
  const byDisk = staged === "." || disk === "D" || (staged === "D" && disk !== ".");
  return byDisk ? disk : staged;
}

/** A commit without a branch is named by its number. */
const branchOf = (head: string, commit: string) => (head === "(detached)" ? commit.slice(0, 8) : head || null);

/** `# branch.ab +2 -1`; only a branch that follows another one has this line. */
function distanceOf(text: string): Pick<GitStatus, "ahead" | "behind"> {
  const [, ahead, behind] = text.match(/(?:^|\0)# branch\.ab \+(\d+) -(\d+)(?:\0|$)/) ?? [];
  return { ...(Number(ahead) ? { ahead: Number(ahead) } : {}), ...(Number(behind) ? { behind: Number(behind) } : {}) };
}

/** Reads `git status --porcelain=v2 -z --branch`. Names are given from the root of the repository. */
export function parseStatus(text: string, prefix: string): Omit<GitStatus, "isRepo"> {
  let head = "";
  let commit = "";
  // A file taken out of the index but not from the disk comes twice; then it is a new one.
  const changes = new Map<string, GitFileChange>();
  const inside = (path: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : undefined);
  const add = (name: string, status: string, dir: boolean, oldName?: string) => {
    const path = inside(name);
    const oldPath = oldName === undefined ? undefined : inside(oldName);
    if (path === undefined) {
      // For the project a file that has moved out of it is gone, if git does not say more in an entry of its own.
      if (oldPath !== undefined && status !== "C" && !changes.has(oldPath))
        changes.set(oldPath, { path: oldPath, status: "D" });
      return;
    }
    changes.set(path, { path, status, ...(oldPath ? { oldPath } : {}), ...(dir ? { dir } : {}) });
  };
  const moved: string[] = [];
  const addMoved = (name: string, state: string, dir: boolean, oldName: string) => {
    // The source of a copy is still there, also after the copy itself is gone.
    add(name, letterOf(state), dir, state === "CD" ? undefined : oldName);
    if (state.endsWith("R")) moved.push(oldName);
  };
  /** What was staged for a file before it was moved on the disk is listed as if the file were still there. */
  const markGone = (name: string) => {
    const old = changes.get(inside(name) ?? "");
    if (!old || old.status === "?") return;
    const { oldPath, ...rest } = old;
    changes.set(old.path, { ...rest, status: "D", ...(oldPath && old.status !== "C" ? { oldPath } : {}) });
  };
  const lines = text.split("\0");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.startsWith("# branch.head ")) head = line.slice("# branch.head ".length);
    if (line.startsWith("# branch.oid ")) commit = line.slice("# branch.oid ".length);
    const [kind, state = "", module = ""] = line.split(" ", 3);
    const letter = letterOf(state);
    // A name follows a fixed number of fields and may itself contain spaces.
    const name = (fields: number) => line.split(" ").slice(fields).join(" ");
    const dir = module.startsWith("S");
    if (kind === "1") add(name(8), letter, dir);
    // The old name comes as a line of its own.
    if (kind === "2") addMoved(name(9), state, dir, lines[++index]);
    if (kind === "u") add(name(10), "U", dir);
    if (kind === "?") add(name(1), "?", line.endsWith("/"));
  }
  for (const name of moved) markGone(name);
  return { branch: branchOf(head, commit), ...distanceOf(text), changes: [...changes.values()] };
}

export async function gitStatus(env: EnvId, path: string): Promise<GitStatus> {
  const [status, prefix] = await Promise.all([
    git(env, path, ["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all"]),
    git(env, path, ["rev-parse", "--show-prefix"]),
  ]);
  // The other message with these words names a repository whose data are missing.
  if (/not a git repository \(or any/i.test(status.stderr)) return { isRepo: false, branch: null, changes: [] };
  for (const result of [status, prefix]) if (result.code !== 0) throw failure(result);
  return { isRepo: true, ...parseStatus(status.stdout, prefix.stdout.trimEnd()) };
}

/** Reads ` 3 files changed, 225 insertions(+), 54 deletions(-)`; what is zero is left out there. */
export function parseLines(text: string): GitStatus["lines"] {
  const count = (word: string) => Number(text.match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0);
  const [added, removed] = [count("insertion"), count("deletion")];
  return added || removed ? { added, removed } : undefined;
}

/** Lines changed in the folder since the last commit. Only a number for the eye, so a failure is no error. */
export async function gitLines(env: EnvId, path: string): Promise<GitStatus["lines"]> {
  const { code, stdout } = await git(env, path, ["diff", ...PLAIN, "--relative", "--shortstat", "HEAD", "--", "."]);
  return code === 0 ? parseLines(stdout) : undefined;
}

/** Folder with the state of the repository, native to the environment; `null` outside of a repository. */
export async function gitFolder(env: EnvId, path: string): Promise<string | null> {
  const { code, stdout } = await git(env, path, ["rev-parse", "--absolute-git-dir"]);
  return code === 0 ? stdout.trimEnd() : null;
}

/** Makes the folder a repository; the name of its first branch comes from the settings of the user. */
export async function gitInit(env: EnvId, path: string): Promise<void> {
  await output(env, path, ["init"]);
}

/** Local branches, the last used first. */
export async function gitBranches(env: EnvId, path: string): Promise<string[]> {
  // The short name of git would be a longer one next to a tag with the same name.
  const format = "--format=%(refname:lstrip=2)";
  const list = await output(env, path, ["for-each-ref", "--sort=-committerdate", format, "refs/heads"]);
  return list.split("\n").filter(Boolean);
}

/** Git itself refuses if uncommitted changes would be lost; its message reaches the user. */
export async function gitCheckout(env: EnvId, path: string, branch: string): Promise<void> {
  if (!(await gitBranches(env, path)).includes(branch)) throw new Error(t().git.noBranch(branch));
  // It may take minutes, and ended halfway it would leave a mixture of two branches and a locked index.
  const result = await git(env, path, ["switch", "--no-guess", branch], { timeout: 0 });
  if (result.code !== 0) throw failure(result);
}

export function parseLog(text: string): GitCommit[] {
  return text
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [hash, author, date, ...subject] = record.split("\u001f");
      return { hash, author, date: Number(date) * 1000, subject: subject.join("\u001f") };
    });
}

/** The last commits, at most `count` of them. */
export async function gitLog(env: EnvId, path: string, count: number): Promise<GitCommit[]> {
  const format = ["-z", "--no-show-signature", "--encoding=UTF-8", "--format=%H%x1f%an%x1f%at%x1f%s"];
  const log = await git(env, path, ["log", ...format, `--max-count=${count}`, "--"]);
  if (/does not have any commits yet/.test(log.stderr)) return [];
  if (log.code !== 0) throw failure(log);
  return parseLog(log.stdout);
}

/** A name with `*` or `[` in it is a name and not a pattern. */
const literal = (file: string) => `:(literal)${file}`;

/** Reads a diff up to the limit; the rest is not even waited for. */
async function readDiff(env: EnvId, path: string, args: string[]): Promise<Pick<GitDiff, "text" | "cut">> {
  const result = await git(env, path, args, { maxBuffer: MAX_DIFF });
  if (result.cut) return { text: result.stdout.slice(0, result.stdout.lastIndexOf("\n") + 1), cut: true };
  if (result.code !== 0) throw failure(result);
  return { text: result.stdout, cut: false };
}

async function uncommittedDiff(env: EnvId, path: string, file: string | undefined): Promise<GitDiff> {
  const [base, { changes }] = await Promise.all([
    gitLog(env, path, 1).then(({ length }) => (length > 0 ? "HEAD" : EMPTY_TREE)),
    gitStatus(env, path),
  ]);
  const wanted = changes.filter((change) => !file || change.path === file);
  // Without the old name a renamed file would look like a new one.
  const old = file ? wanted.flatMap(({ oldPath }) => oldPath ?? []) : [];
  const names = [file ?? ".", ...old].map(literal);
  const tracked = await readDiff(env, path, ["diff", ...PLAIN, "--relative", base, "--", ...names]);
  const added = wanted.filter(({ status }) => status === "?").map((change) => change.path);
  // Behind an unfinished change they would look like lines of it.
  if (tracked.cut) return { ...tracked, hidden: added.length };
  const fresh = await freshDiff(env, path, added, MAX_DIFF - tracked.text.length);
  return { ...fresh, text: tracked.text + fresh.text };
}

/** Changes of a commit against its first parent, or the uncommitted ones if `commit` is `null`. */
export async function gitDiff(env: EnvId, path: string, commit: string | null, file?: string): Promise<GitDiff> {
  if (!commit) return uncommittedDiff(env, path, file);
  // The first commit has no parent; the user's settings may leave its changes out.
  const show = ["-c", "log.showRoot=true", "show", "--format=", "--no-show-signature", "-m", "--first-parent"];
  const read = await readDiff(env, path, [
    ...show,
    "--relative",
    ...PLAIN,
    commit,
    "--",
    ...(file ? [literal(file)] : []),
  ]);
  return { ...read, hidden: 0 };
}
