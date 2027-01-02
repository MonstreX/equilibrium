import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { host, type TabProcesses } from "../../src/main/env/host";
import { gitBranches } from "../../src/main/git/branches";
import { gitCommit, gitLastCommit, gitStage, gitUndoCommit } from "../../src/main/git/commit";
import { gitStatus } from "../../src/main/git/git";
import { gitAbortMerge, gitMerge, gitStash, gitStashPop } from "../../src/main/git/merge";
import { GitWriter } from "../../src/main/git/write";

/** Merge, Stash and Undo with a real git. */
const isWindows = process.platform === "win32";
const ENV = isWindows ? "win" : "linux";
let root: string;
let repo: string;
let writer: GitWriter;
let jobs: TabProcesses;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString().trimEnd();
const put = (name: string, text: string) => writeFileSync(join(repo, name), text);
const read = (name: string) => readFileSync(join(repo, name), "utf8");
const commit = (name: string, text: string, message: string) => {
  put(name, text);
  git("add", ".");
  git("commit", "-q", "-m", message);
};

beforeAll(() => {
  // Neither the settings of the user nor the program that keeps their logins take part.
  vi.stubEnv("GIT_CONFIG_GLOBAL", isWindows ? "NUL" : "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  root = mkdtempSync(join(tmpdir(), "ade-git-merge-"));
  jobs = host.tabProcesses(join(import.meta.dirname, "../../resources/shell"));
});
afterAll(() => {
  jobs.dispose();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

let count = 0;
beforeEach(() => {
  writer = new GitWriter(jobs);
  repo = join(root, `проект ${++count}`);
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  for (const [name, value] of Object.entries({
    "user.name": "Test",
    "user.email": "t@test",
    "core.autocrlf": "false",
  }))
    git("config", name, value);
  commit("a.txt", "one\n", "first");
});

describe("merge", () => {
  const merge = (branch: string, remote?: string) => gitMerge(writer, ENV, repo, branch, remote);

  it("brings the commits of another branch in, and says when there are none", async () => {
    git("switch", "-q", "-c", "side");
    commit("b.txt", "b\n", "on the side");
    git("switch", "-q", "main");
    commit("c.txt", "c\n", "on main");
    expect(await merge("side")).toBe("merged");
    expect(git("log", "-1", "--format=%s")).toBe("Merge branch 'side'");
    expect(await merge("side")).toBe("nothing");
    await expect(merge("nowhere")).rejects.toThrow("No such branch: nowhere");
    // One that is only on a server has to be named as such.
    git("update-ref", "refs/remotes/origin/theirs", "side~1");
    git("remote", "add", "origin", "../nowhere.git");
    await expect(merge("theirs")).rejects.toThrow("No such branch: theirs");
    expect(await merge("theirs", "origin")).toBe("nothing");
  });

  it("takes the branch, and not a tag with the same name", async () => {
    git("tag", "side");
    git("switch", "-q", "-c", "side");
    commit("b.txt", "b\n", "on the side");
    git("switch", "-q", "main");
    expect(await merge("side")).toBe("merged");
    expect(read("b.txt")).toBe("b\n");
  });

  const conflict = async () => {
    git("switch", "-q", "-c", "side");
    commit("a.txt", "theirs\n", "on the side");
    git("switch", "-q", "main");
    commit("a.txt", "mine\n", "on main");
    expect(await merge("side")).toBe("conflicts");
  };

  it("waits with a conflict, and ends with a commit in words of git", async () => {
    await conflict();
    expect(await gitStatus(ENV, repo)).toMatchObject({ merging: true, changes: [{ path: "a.txt", status: "U" }] });
    // Another merge meanwhile is an error, and not this conflict once more.
    await expect(merge("side")).rejects.toThrow();
    put("a.txt", "both\n");
    await gitStage(writer, ENV, repo, ["a.txt"], true);
    await gitCommit(writer, ENV, repo, "");
    expect(git("log", "-1", "--format=%B")).toBe("Merge branch 'side'");
    expect((await gitLastCommit(ENV, repo))?.parents).toBe(2);
    expect(await gitStatus(ENV, repo)).not.toHaveProperty("merging");
  });

  it("shows what a hook says that refuses, and speaks of no conflict", async () => {
    git("switch", "-q", "-c", "side");
    commit("b.txt", "b\n", "on the side");
    git("switch", "-q", "main");
    commit("c.txt", "c\n", "on main");
    const hook = "#!/bin/sh\necho NEEDS-A-TICKET >&2\nexit 1\n";
    writeFileSync(join(repo, ".git", "hooks", "commit-msg"), hook, { mode: 0o755 });
    await expect(merge("side")).rejects.toThrow("NEEDS-A-TICKET");
    expect(await gitStatus(ENV, repo)).toMatchObject({ merging: true });
  });

  it("finds a conflict outside of the folder of the project", async () => {
    mkdirSync(join(repo, "inside"));
    commit("inside/x.txt", "x\n", "inside");
    git("switch", "-q", "-c", "side");
    commit("a.txt", "theirs\n", "on the side");
    git("switch", "-q", "main");
    commit("a.txt", "mine\n", "on main");
    expect(await gitMerge(writer, ENV, join(repo, "inside"), "side")).toBe("conflicts");
  });

  it("goes back to what was there before", async () => {
    await conflict();
    await gitAbortMerge(writer, ENV, repo);
    expect(read("a.txt")).toBe("mine\n");
    expect(await gitStatus(ENV, repo)).toMatchObject({ branch: "main", changes: [] });
  });

  it("knows a merge also from a folder inside of the repository", async () => {
    await conflict();
    mkdirSync(join(repo, "inside"));
    put("inside/new.txt", "x\n");
    expect(await gitStatus(ENV, join(repo, "inside"))).toMatchObject({
      merging: true,
      changes: [{ path: "new.txt", status: "?" }],
    });
  });

  it("loses no changes that are not committed", async () => {
    git("switch", "-q", "-c", "side");
    commit("a.txt", "theirs\n", "on the side");
    git("switch", "-q", "main");
    put("a.txt", "not committed\n");
    await expect(merge("side")).rejects.toThrow("a.txt");
    expect(read("a.txt")).toBe("not committed\n");
  });
});

describe("stash", () => {
  const stash = (message = "") => gitStash(writer, ENV, repo, message);

  it("lays all changes aside, new files too, and puts them back", async () => {
    put("a.txt", "two\n");
    put("new.txt", "new\n");
    expect(await stash("Моя работа")).toBe(true);
    expect((await gitStatus(ENV, repo)).changes).toEqual([]);
    expect(git("stash", "list", "--format=%s")).toBe("On main: Моя работа");
    expect((await gitBranches(ENV, repo)).hasStash).toBe(true);
    await gitStashPop(writer, ENV, repo);
    expect(read("a.txt")).toBe("two\n");
    expect(read("new.txt")).toBe("new\n");
    expect(await gitBranches(ENV, repo)).not.toHaveProperty("hasStash");
  });

  it("leaves alone what is outside of the folder of the project", async () => {
    const inside = join(repo, "inside");
    mkdirSync(inside);
    commit("inside/in.txt", "one\n", "inside");
    put("a.txt", "mine outside\n");
    expect(await gitStash(writer, ENV, inside, "")).toBe(false);
    put("inside/new.txt", "new\n");
    expect(await gitStash(writer, ENV, inside, "")).toBe(true);
    put("inside/in.txt", "two\n");
    put("inside/new [1].txt", "new\n");
    git("add", "a.txt");
    expect(await gitStash(writer, ENV, inside, "")).toBe(true);
    expect((await gitStatus(ENV, inside)).changes).toEqual([]);
    expect(read("a.txt")).toBe("mine outside\n");
    await gitStashPop(writer, ENV, inside);
    expect([read("inside/in.txt"), read("inside/new [1].txt")]).toEqual(["two\n", "new\n"]);
  });

  it("says when there is nothing to lay aside or to put back", async () => {
    expect(await stash()).toBe(false);
    await expect(gitStashPop(writer, ENV, repo)).rejects.toThrow("Nothing is laid aside");
  });

  it("keeps what does not go in", async () => {
    put("a.txt", "aside\n");
    await stash();
    commit("a.txt", "other\n", "another one");
    await expect(gitStashPop(writer, ENV, repo)).rejects.toThrow(/still laid aside[\s\S]*a\.txt/);
    expect(git("stash", "list").split("\n")).toHaveLength(1);
  });
});

describe("undo", () => {
  const undo = async () => gitUndoCommit(writer, ENV, repo, (await gitLastCommit(ENV, repo))?.hash ?? "");

  it("takes the last commit back and leaves its changes ticked", async () => {
    commit("b.txt", "b\n", "second");
    await undo();
    expect(git("log", "--format=%s")).toBe("first");
    expect((await gitStatus(ENV, repo)).changes).toEqual([{ path: "b.txt", status: "A", staged: "all" }]);
    expect(existsSync(join(repo, "b.txt"))).toBe(true);
  });

  it("refuses the first commit, a merge, what a server has, and another one than was seen", async () => {
    await expect(undo()).rejects.toThrow("first commit");
    const first = git("rev-parse", "HEAD");
    commit("b.txt", "b\n", "second");
    await expect(gitUndoCommit(writer, ENV, repo, first)).rejects.toThrow("has changed");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    await expect(undo()).rejects.toThrow("on a server already");
    git("switch", "-q", "-c", "side", first);
    commit("c.txt", "c\n", "on the side");
    git("merge", "-q", "--no-edit", "main");
    await expect(undo()).rejects.toThrow("a merge");
  });
});
