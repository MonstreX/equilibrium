import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseNames } from "../../src/main/git/commit-files";
import { gitDiff } from "../../src/main/git/git";
import { formsOf, gitCommitDetails, gitHistory, parseRefs } from "../../src/main/git/history";
import type { GitHistoryQuery } from "../../src/shared/git";

const isWindows = process.platform === "win32";
const ENV = isWindows ? "win" : "linux";
let root: string;
let repo: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString().trimEnd();
/** One minute after another, so the order is certain. */
let minute = 0;
const commit = (text: string, author = "Анна <anna@test>") => {
  const date = `2027-01-01T10:${String(minute++).padStart(2, "0")}:00Z`;
  const env = { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  execFileSync("git", ["commit", "-q", "--allow-empty", "--author", author, "-m", text], { cwd: repo, env });
};
const history = (query: Partial<GitHistoryQuery> = {}) =>
  gitHistory(ENV, repo, { count: 50, isAll: false, words: "", ...query });
const subjects = async (query?: Partial<GitHistoryQuery>) => (await history(query)).commits.map((one) => one.subject);

beforeAll(() => {
  // The settings of the user must not decide how these tests end.
  vi.stubEnv("GIT_CONFIG_GLOBAL", isWindows ? "NUL" : "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  root = mkdtempSync(join(tmpdir(), "ade-git-history-"));
  repo = join(root, "repo");
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  for (const [name, value] of [
    ["user.name", "Test"],
    ["user.email", "t@test"],
    ["core.autocrlf", "false"],
  ])
    git("config", name, value);
  writeFileSync(join(repo, "old name.txt"), "one\ntwo\nthree\nfour\n");
  git("add", ".");
  commit("First");
  git("init", "-q", "--bare", "../server.git");
  git("remote", "add", "origin", "../server.git");
  git("push", "-q", "-u", "origin", "main");
  git("switch", "-q", "-c", "side");
  commit("On the side", "Пётр <petr@test>");
  git("switch", "-q", "main");
  git("mv", "old name.txt", "новое.txt");
  commit("Исправить прыжок чата\n\nA word only in the body: Zebra");
  git("tag", "v1");
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("history", () => {
  it("tells of each commit its parents, its names and whether a server has it", async () => {
    const { commits, hasMore } = await history();
    expect(hasMore).toBe(false);
    expect(commits).toMatchObject([
      {
        ...{ subject: "Исправить прыжок чата", author: "Анна", isLocal: true },
        ...{
          parents: [commits[1].hash],
          refs: [
            { kind: "branch", name: "main", isCurrent: true },
            { kind: "tag", name: "v1" },
          ],
        },
      },
      { subject: "First", parents: [], refs: [{ kind: "remote", name: "origin/main" }] },
    ]);
    expect(commits[1]).not.toHaveProperty("isLocal");
  });

  it("has the commits of all branches on wish, and says that there are more", async () => {
    expect(await subjects({ isAll: true })).toContain("On the side");
    const some = await history({ count: 1 });
    expect(some.commits).toHaveLength(1);
    expect(some.hasMore).toBe(true);
  });

  it("finds words in the whole message, authors and numbers, with small and large letters", async () => {
    expect(await subjects({ words: "zebra" })).toEqual(["Исправить прыжок чата"]);
    expect(await subjects({ words: "исправить" })).toEqual(["Исправить прыжок чата"]);
    expect(await subjects({ words: "анна" })).toEqual(["Исправить прыжок чата", "First"]);
    expect(await subjects({ words: "пётр" })).toEqual([]);
    expect(await subjects({ words: "пётр", isAll: true })).toEqual(["On the side"]);
    expect(await subjects({ words: git("rev-parse", "HEAD~1").slice(0, 7).toUpperCase() })).toEqual(["First"]);
    // Nothing in it has a meaning of its own.
    expect(await subjects({ words: ".*" })).toEqual([]);
    expect(await subjects({ words: "--all" })).toEqual([]);
  });

  it("shows a commit with its whole message and its files", async () => {
    const details = await gitCommitDetails(ENV, repo, git("rev-parse", "HEAD"));
    expect(details).toMatchObject({
      ...{ author: "Анна", mail: "anna@test" },
      message: "Исправить прыжок чата\n\nA word only in the body: Zebra",
      files: [{ path: "новое.txt", oldPath: "old name.txt", status: "R" }],
    });
    // A renamed file is no new one in its difference either.
    const { text } = await gitDiff(ENV, repo, details.hash, "новое.txt");
    expect(text).toContain("rename from old name.txt");
    const first = await gitCommitDetails(ENV, repo, git("rev-parse", "HEAD~1"));
    expect(first.files).toEqual([{ path: "old name.txt", status: "A" }]);
  });

  it("is empty before the first commit", async () => {
    const empty = join(root, "empty");
    git("init", "-q", empty);
    for (const isAll of [false, true])
      expect(await gitHistory(ENV, empty, { count: 5, isAll, words: "" })).toEqual({ commits: [], hasMore: false });
  });
});

it("reads the names at a commit", () => {
  expect(parseRefs("")).toEqual([]);
  expect(parseRefs("HEAD, refs/heads/fix/a,b, refs/remotes/origin/HEAD, refs/stash")).toEqual([
    { kind: "head", name: "HEAD" },
    { kind: "branch", name: "fix/a,b" },
  ]);
});

it("reads the files of a commit, also those that were copied", () => {
  expect(parseNames("M\0a b\0C100\0from\0to\0D\0gone\0")).toEqual([
    { path: "a b", status: "M" },
    { path: "to", status: "C", oldPath: "from" },
    { path: "gone", status: "D" },
  ]);
});

it("looks for other words than English ones in each form", () => {
  expect(formsOf("Fix")).toEqual(["Fix"]);
  expect(formsOf("прыжок")).toEqual(["прыжок", "ПРЫЖОК", "Прыжок"]);
});
