import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { host, type TabProcesses } from "../../src/main/env/host";
import { gitCheckout, gitFetch, gitNewBranch, gitPull, gitPush } from "../../src/main/git/actions";
import { gitBranches, gitToPush, parseBranches } from "../../src/main/git/branches";
import { gitStatus } from "../../src/main/git/git";
import { GitWriter } from "../../src/main/git/write";

/** Branches and what goes to a server and comes from it. The server is a bare repository in a folder. */
const ENV = process.platform === "win32" ? "win" : "linux";
let root: string;
let repo: string;
/** The copy of somebody else. */
let other: string;
let writer: GitWriter;
let jobs: TabProcesses;
const gitIn = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
const git = (...args: string[]) => gitIn(repo, ...args);

beforeAll(() => {
  // Neither the settings of the user nor the program that keeps their logins take part.
  vi.stubEnv("GIT_CONFIG_GLOBAL", ENV === "win" ? "NUL" : "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  // Git sets it while the tests run as the hook of a commit, and a submodule has its index elsewhere.
  vi.stubEnv("GIT_INDEX_FILE", undefined);
  for (const who of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv(`GIT_${who}_NAME`, "Test");
    vi.stubEnv(`GIT_${who}_EMAIL`, "t@test");
  }
  root = mkdtempSync(join(tmpdir(), "ade-git-server-"));
  jobs = host.tabProcesses(join(import.meta.dirname, "../../resources/shell"));
});
afterAll(() => {
  jobs.dispose();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const commit = (cwd: string, text: string) => gitIn(cwd, "commit", "-q", "--allow-empty", "-m", text);

let count = 0;
beforeEach(() => {
  writer = new GitWriter(jobs);
  const place = `${++count}`;
  gitIn(root, "init", "-q", "--bare", "-b", "main", `${place}.git`);
  gitIn(root, "init", "-q", "-b", "main", `mine ${place}`);
  repo = join(root, `mine ${place}`);
  commit(repo, "first");
  git("remote", "add", "origin", join(root, `${place}.git`));
  git("push", "-q", "-u", "origin", "main");
  gitIn(root, "clone", "-q", `${place}.git`, `other ${place}`);
  other = join(root, `other ${place}`);
});

const pushAll = async () => gitPush(writer, ENV, repo, await gitToPush(ENV, repo));
const onServer = (branch: string) => git("ls-remote", "origin", `refs/heads/${branch}`).split("\t")[0];

describe("branches", () => {
  it("tells those of a server by its name, which may have a slash, and leaves mere pointers out", () => {
    const lines = [
      "*\0refs/heads/fix/one\0\0aa",
      " \0refs/heads/main\0\0bb",
      " \0refs/remotes/origin/HEAD\0refs/remotes/origin/main\0bb",
      " \0refs/remotes/origin/main\0\0bb",
      " \0refs/remotes/origin/mine/fix/one\0\0cc",
      " \0refs/remotes/gone/main\0\0cc",
    ];
    expect(parseBranches(lines.join("\n"), ["origin", "origin/mine"])).toEqual([
      { name: "fix/one", hash: "aa", current: true },
      { name: "main", hash: "bb" },
      { name: "main", hash: "bb", remote: "origin" },
      { name: "fix/one", hash: "cc", remote: "origin/mine" },
    ]);
  });

  it("takes over a branch of the server, and goes to the one that is here if there is one", async () => {
    gitIn(other, "switch", "-q", "-c", "fix/one");
    commit(other, "theirs");
    gitIn(other, "push", "-q", "-u", "origin", "fix/one");
    await expect(gitCheckout(writer, ENV, repo, "fix/one", "origin")).rejects.toThrow("No such branch: fix/one");
    await gitFetch(writer, ENV, repo);
    expect((await gitBranches(ENV, repo)).branches).toContainEqual({
      ...{ name: "fix/one", remote: "origin" },
      hash: gitIn(other, "rev-parse", "HEAD"),
    });
    await gitCheckout(writer, ENV, repo, "fix/one", "origin");
    expect(await gitStatus(ENV, repo)).toMatchObject({ branch: "fix/one", upstream: "origin/fix/one" });
    commit(repo, "mine");
    await gitCheckout(writer, ENV, repo, "main");
    await gitCheckout(writer, ENV, repo, "fix/one", "origin");
    expect(git("log", "-1", "--format=%s")).toBe("mine");
  });

  it("begins a new branch here, and refuses names that git would take for something else", async () => {
    await gitNewBranch(writer, ENV, repo, "feature/новая");
    expect((await gitStatus(ENV, repo)).branch).toBe("feature/новая");
    for (const name of ["two words", "-f", "@{-1}", "", "a..b"])
      await expect(gitNewBranch(writer, ENV, repo, name)).rejects.toThrow();
    await expect(gitNewBranch(writer, ENV, repo, "main")).rejects.toThrow("already exists");
    expect((await gitStatus(ENV, repo)).branch).toBe("feature/новая");
  });
});

describe("push", () => {
  it("sends a new branch and follows it from then on", async () => {
    await gitNewBranch(writer, ENV, repo, "fix");
    commit(repo, "one");
    commit(repo, "two");
    const what = await gitToPush(ENV, repo);
    expect(what).toMatchObject({ remote: "origin", branch: "fix", isNew: true, total: 2, behind: 0 });
    expect(what.commits.map(({ subject }) => subject)).toEqual(["two", "one"]);
    await gitPush(writer, ENV, repo, what);
    expect(onServer("fix")).toBe(what.hash);
    expect(await gitStatus(ENV, repo)).toMatchObject({ upstream: "origin/fix" });
    commit(repo, "three");
    expect(await gitToPush(ENV, repo)).toMatchObject({ isNew: false, total: 1 });
  });

  it("sends a branch to one of its own name, also if it follows another", async () => {
    git("switch", "-q", "-c", "fix", "--track", "origin/main");
    commit(repo, "one");
    const before = onServer("main");
    expect(await gitToPush(ENV, repo)).toMatchObject({ branch: "fix", isNew: true, total: 1 });
    await pushAll();
    expect(onServer("main")).toBe(before);
    expect(onServer("fix")).toBe(git("rev-parse", "HEAD"));
  });

  it("does not send what the user has not seen", async () => {
    commit(repo, "seen");
    const what = await gitToPush(ENV, repo);
    commit(repo, "not seen");
    await expect(gitPush(writer, ENV, repo, what)).rejects.toThrow();
    expect(onServer("main")).not.toBe(what.hash);
  });

  it("leaves tags here, also if the settings say otherwise", async () => {
    git("config", "push.followTags", "true");
    commit(repo, "one");
    git("tag", "-a", "v1", "-m", "v1");
    await pushAll();
    expect(git("ls-remote", "--tags", "origin")).toBe("");
  });

  it.each([
    ["push.recurseSubmodules", "on-demand"],
    ["submodule.recurse", "true"],
  ])(
    "sends no submodule along with %s, and names one that is not on its server",
    async (name, value) => {
      vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
      gitIn(root, "init", "-q", "--bare", "-b", "main", `lib ${count}.git`);
      const library = join(root, `lib ${count}.git`);
      gitIn(root, "clone", "-q", library, `lib ${count}`);
      commit(join(root, `lib ${count}`), "first of the library");
      gitIn(join(root, `lib ${count}`), "push", "-q", "origin", "HEAD:main");
      git("submodule", "--quiet", "add", library, "lib");
      commit(join(repo, "lib"), "only here");
      git("add", "lib");
      commit(repo, "with the library");
      git("config", name, value);
      await expect(pushAll()).rejects.toThrow(/lib/);
      expect(gitIn(library, "log", "--format=%s", "main")).toBe("first of the library");
      gitIn(join(repo, "lib"), "push", "-q", "origin", "HEAD:main");
      await pushAll();
      expect(onServer("main")).toBe(git("rev-parse", "HEAD"));
    },
    30_000,
  );

  it("forces nothing when the server has more, and says to pull first", async () => {
    commit(other, "theirs");
    gitIn(other, "push", "-q");
    const theirs = onServer("main");
    commit(repo, "mine");
    await expect(pushAll()).rejects.toThrow(/Pull[\s\S]*rejected/);
    expect(onServer("main")).toBe(theirs);
    await gitFetch(writer, ENV, repo);
    expect(await gitToPush(ENV, repo)).toMatchObject({ total: 1, behind: 1 });
  });

  it("says why there is nowhere to go", async () => {
    git("switch", "-q", "--detach");
    await expect(gitToPush(ENV, repo)).rejects.toThrow("not on a branch");
    git("switch", "-q", "main");
    git("remote", "remove", "origin");
    await expect(gitToPush(ENV, repo)).rejects.toThrow();
    await expect(gitFetch(writer, ENV, repo)).rejects.toThrow();
  });
});

describe("pull", () => {
  it("goes forward and tells how many commits have come", async () => {
    expect(await gitPull(writer, ENV, repo)).toBe(0);
    commit(other, "one");
    commit(other, "two");
    gitIn(other, "push", "-q");
    expect(await gitPull(writer, ENV, repo)).toBe(2);
    expect(git("log", "-1", "--format=%s")).toBe("two");
  });

  it("changes nothing when both sides have commits", async () => {
    commit(other, "theirs");
    gitIn(other, "push", "-q");
    commit(repo, "mine");
    const before = git("rev-parse", "HEAD");
    await expect(gitPull(writer, ENV, repo)).rejects.toThrow(/origin\/main/);
    expect(git("rev-parse", "HEAD")).toBe(before);
    expect(git("status", "--porcelain")).toBe("");
  });

  it("keeps changes that are not committed, and lets git refuse", async () => {
    writeFileSync(join(other, "a.txt"), "theirs\n");
    gitIn(other, "add", ".");
    commit(other, "theirs");
    gitIn(other, "push", "-q");
    writeFileSync(join(repo, "a.txt"), "mine\n");
    await expect(gitPull(writer, ENV, repo)).rejects.toThrow("a.txt");
    expect(git("status", "--porcelain")).toBe("?? a.txt");
  });

  it("says that a branch follows none", async () => {
    await gitNewBranch(writer, ENV, repo, "alone");
    await expect(gitPull(writer, ENV, repo)).rejects.toThrow("alone");
  });
});
