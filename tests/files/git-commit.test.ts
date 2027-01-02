import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { host, type TabProcesses } from "../../src/main/env/host";
import { gitCommit, gitLastCommit, gitStage } from "../../src/main/git/commit";
import { gitStatus } from "../../src/main/git/git";
import { GitWriter } from "../../src/main/git/write";

/** What is ticked for the next commit, and the commit, with a real git. */
const isWindows = process.platform === "win32";
const ENV = isWindows ? "win" : "linux";
let root: string;
let repo: string;
let writer: GitWriter;
let jobs: TabProcesses;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString().trimEnd();
const put = (name: string, text: string) => writeFileSync(join(repo, name), text);
const gone = (name: string) => rmSync(join(repo, name));

beforeAll(() => {
  // Neither the settings of the user nor the program that keeps their logins take part.
  vi.stubEnv("GIT_CONFIG_GLOBAL", isWindows ? "NUL" : "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  root = mkdtempSync(join(tmpdir(), "ade-git-commit-"));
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
    "core.quotePath": "false",
  }))
    git("config", name, value);
});

const begin = (...names: string[]) => {
  for (const name of names) put(name, `${name}\nsecond line\nthird line\n`);
  git("add", ".");
  git("commit", "-q", "-m", "first");
};
const stage = (...files: string[]) => gitStage(writer, ENV, repo, files, true);
const unstage = (...files: string[]) => gitStage(writer, ENV, repo, files, false);
const commit = (message: string, amends?: string) => gitCommit(writer, ENV, repo, message, amends);
const staged = async () =>
  Object.fromEntries((await gitStatus(ENV, repo)).changes.map((change) => [change.path, change.staged ?? "none"]));
const short = () => git("status", "--porcelain").split("\n");

describe("ticks", () => {
  it("takes changed, new and deleted files, and gives them back", async () => {
    begin("changed.txt", "deleted.txt", "other.txt");
    put("changed.txt", "x\n");
    put("other.txt", "x\n");
    put("new.txt", "x\n");
    gone("deleted.txt");
    await stage("changed.txt", "new.txt", "deleted.txt");
    expect(short()).toEqual(["M  changed.txt", "D  deleted.txt", "A  new.txt", " M other.txt"]);
    await unstage("new.txt", "deleted.txt");
    expect(await staged()).toEqual({
      "changed.txt": "all",
      "deleted.txt": "none",
      "other.txt": "none",
      "new.txt": "none",
    });
  });

  it("takes all of a file of which only a part was taken", async () => {
    begin("a.txt");
    put("a.txt", "one\n");
    git("add", ".");
    put("a.txt", "two\n");
    expect(await staged()).toEqual({ "a.txt": "part" });
    await stage("a.txt");
    expect(git("show", ":a.txt")).toBe("two");
    // The file on the disk stays as it is when it is taken out again.
    await unstage("a.txt");
    expect(readFileSync(join(repo, "a.txt"), "utf8")).toBe("two\n");
  });

  it("works before the first commit", async () => {
    put("a.txt", "one\n");
    put("b.txt", "one\n");
    await stage("a.txt", "b.txt");
    await unstage("b.txt");
    expect(short()).toEqual(["A  a.txt", "?? b.txt"]);
  });

  it("takes names as they are, also those that look like patterns", async () => {
    const names = ["a b.txt", "[x].txt", "x.txt", "Ёлка.txt", "-f", ":!x", ...(isWindows ? [] : ['"q".txt', "*"])];
    // Windows allows no colon in a name.
    const allowed = isWindows ? names.filter((name) => !name.includes(":")) : names;
    begin("start");
    for (const name of allowed) put(name, "one\n");
    for (const name of allowed) {
      await stage(name);
      expect(Object.entries(await staged()).filter(([, tick]) => tick === "all")).toEqual([[name, "all"]]);
      await unstage(name);
      expect(Object.values(await staged()).every((tick) => tick === "none")).toBe(true);
    }
  });

  it("gives both halves of a renamed file back", async () => {
    begin("old.txt");
    renameSync(join(repo, "old.txt"), join(repo, "new.txt"));
    await stage("old.txt", "new.txt");
    expect(short()).toEqual(["R  old.txt -> new.txt"]);
    await stage("new.txt");
    await unstage("new.txt");
    expect(short()).toEqual([" D old.txt", "?? new.txt"]);
  });

  it("takes a folder in the place of a file", async () => {
    begin("a", "b.txt");
    gone("a");
    mkdirSync(join(repo, "a"));
    put("a/inside.txt", "one\n");
    await stage("a", "a/inside.txt");
    expect(git("ls-files")).toBe("a/inside.txt\nb.txt");
  });

  it("does nothing for a file that has no changes any more", async () => {
    begin("a.txt");
    await stage("a.txt", "nowhere.txt");
    expect(await staged()).toEqual({});
  });

  it("tells how much is ticked outside of the folder of the project", async () => {
    mkdirSync(join(repo, "inside"));
    begin("a.txt", "b.txt", "inside/c.txt");
    for (const name of ["a.txt", "b.txt", "inside/c.txt"]) put(name, "x\n");
    git("add", "a.txt");
    const inside = join(repo, "inside");
    expect(await gitStatus(ENV, inside)).toMatchObject({ stagedOutside: 1, changes: [{ path: "c.txt" }] });
    await gitStage(writer, ENV, inside, ["c.txt"], true);
    expect(short()).toEqual(["M  a.txt", " M b.txt", "M  inside/c.txt"]);
  });
});

describe("commit", () => {
  it("has only what is ticked, and the message as it was typed", async () => {
    begin("a.txt", "b.txt");
    put("a.txt", "x\n");
    put("b.txt", "x\n");
    await stage("a.txt");
    await commit("Заголовок\n\n#5 stays\n");
    expect(git("log", "-1", "--format=%B").trimEnd()).toBe("Заголовок\n\n#5 stays");
    expect(short()).toEqual([" M b.txt"]);
  });

  it("amends the last commit, and only that one", async () => {
    begin("a.txt");
    put("a.txt", "x\n");
    await stage("a.txt");
    await commit("second");
    const second = await gitLastCommit(ENV, repo);
    expect(second).toMatchObject({ message: "second", isOnServer: false });
    await commit("better words", second?.hash);
    expect(git("log", "--format=%s")).toBe("better words\nfirst");
    // An agent may have made another one since.
    await expect(commit("again", second?.hash)).rejects.toThrow("has changed");
  });

  it("does not amend what a server has", async () => {
    begin("a.txt");
    git("init", "-q", "--bare", `../server ${count}.git`);
    git("remote", "add", "origin", `../server ${count}.git`);
    git("push", "-q", "origin", "main");
    const last = await gitLastCommit(ENV, repo);
    expect(last?.isOnServer).toBe(true);
    await expect(commit("other words", last?.hash)).rejects.toThrow("on a server already");
    expect(git("log", "--format=%s")).toBe("first");
  });

  it("knows no last commit before the first one", async () => {
    expect(await gitLastCommit(ENV, repo)).toBeNull();
  });

  it("passes on what git says when nobody has told it who the user is", async () => {
    begin("a.txt");
    git("config", "--unset", "user.name");
    git("config", "--unset", "user.email");
    git("config", "user.useConfigOnly", "true");
    put("a.txt", "x\n");
    await stage("a.txt");
    await expect(commit("no name")).rejects.toThrow(/git config --global user\.email/);
    expect(await staged()).toEqual({ "a.txt": "all" });
  });
});
