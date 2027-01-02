import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RunResult } from "../../src/main/env/exec";
import { host, type TabProcesses } from "../../src/main/env/host";
import type { SpawnRequest } from "../../src/main/env/run";
import { pullPage, repoOf } from "../../src/main/git/gh";
import { gitPullDiff, gitPullWay, gitSendPull, gitToPull, pageIn } from "../../src/main/git/pull-request";
import { GitWriter } from "../../src/main/git/write";
import { firstWords, type GitPullWanted, type GitToPull, withoutPush } from "../../src/shared/pull-request";

/** `gh` is never started: no test may reach GitHub. */
const gh = vi.hoisted(() => vi.fn<(request: SpawnRequest, input: string) => Promise<RunResult>>());
vi.mock("../../src/main/env/run", async (original) => ({
  ...(await original<typeof import("../../src/main/env/run")>()),
  runAgent: gh,
}));

const ENV = process.platform === "win32" ? "win" : "linux";
let root: string;
let repo: string;
/** A bare repository in a folder. */
let server: string;
let writer: GitWriter;
let jobs: TabProcesses;
const gitIn = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
const git = (...args: string[]) => gitIn(repo, ...args);
const commit = (name: string, text: string, message: string) => {
  writeFileSync(join(repo, name), text);
  git("add", ".");
  git("commit", "-q", "-m", message);
};
const onServer = (branch: string) => gitIn(server, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`);
const answers = (stdout: string, stderr = "", code = 0) => gh.mockResolvedValueOnce({ code, stdout, stderr });

beforeAll(() => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", ENV === "win" ? "NUL" : "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  for (const who of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv(`GIT_${who}_NAME`, "Test");
    vi.stubEnv(`GIT_${who}_EMAIL`, "t@test");
  }
  root = mkdtempSync(join(tmpdir(), "ade-git-pull-"));
  jobs = host.tabProcesses(join(import.meta.dirname, "../../resources/shell"));
});
afterAll(() => {
  jobs.dispose();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

let count = 0;
beforeEach(() => {
  gh.mockReset();
  writer = new GitWriter(jobs);
  const place = `${++count}`;
  gitIn(root, "init", "-q", "--bare", "-b", "main", `${place}.git`);
  repo = join(root, `mine ${place}`);
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  // No test may reach a real server, also not by a mistake in it.
  git("config", "http.proxy", "http://127.0.0.1:9");
  commit("a.txt", "one\ntwo\n", "first");
  server = join(root, `${place}.git`);
  git("remote", "add", "origin", server);
  git("push", "-q", "-u", "origin", "main");
  git("switch", "-q", "-c", "feature/new-search");
});
/** From now on the server is GitHub by its name, and still the folder for everything that is sent there. */
const callItGithub = () => {
  git("remote", "set-url", "origin", "https://github.com/test/shop");
  git("remote", "set-url", "--push", "origin", server);
};

const wanted = (what: GitToPull, more: Partial<GitPullWanted> = {}): GitPullWanted => {
  const { remote, branch, hash, sent, base, baseHash } = what;
  const shown = { remote, branch, hash, base, baseHash, ...(sent && { sent }) };
  return { how: "both", way: "gh", shown, title: "Search", text: "- All of it", isDraft: false, ...more };
};
const send = (what: GitPullWanted) => gitSendPull(writer, ENV, repo, what);

describe("what a pull request would have", () => {
  it("tells the commits, the files with their lines, and what does not go", async () => {
    commit("a.txt", "one\nthree\nfour\n", "Поиск");
    git("mv", "a.txt", "новый [1].txt");
    commit("b.png", "\0\x01", "A picture");
    writeFileSync(join(repo, "left.txt"), "x");
    const what = await gitToPull(ENV, repo);
    expect(what).toMatchObject({
      ...{ remote: "origin", branch: "feature/new-search", base: "main", bases: ["main"] },
      ...{ total: 2, unsent: 2, behind: 0, uncommitted: ["left.txt"] },
    });
    expect(what).not.toHaveProperty("sent");
    expect(what.commits.map(({ subject, isLocal }) => [subject, isLocal])).toEqual([
      ["A picture", true],
      ["Поиск", true],
    ]);
    expect(what.files.map(({ path, lines }) => [path, lines])).toEqual([
      ["a.txt", expect.anything()],
      ["b.png", undefined],
      ["новый [1].txt", { added: 3, removed: 0 }],
    ]);
    const { text } = await gitPullDiff(ENV, repo, what.baseHash, what.hash, "новый [1].txt");
    expect(text).toContain("+three");
    expect(text).not.toContain("b.png");
  });

  it("knows the main branch of the server, and takes another one on wish", async () => {
    git("push", "-q", "origin", "main:release");
    commit("a.txt", "x\n", "change");
    expect(await gitToPull(ENV, repo)).toMatchObject({ base: "main", bases: ["main", "release"] });
    expect((await gitToPull(ENV, repo, "release")).base).toBe("release");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
    expect((await gitToPull(ENV, repo)).base).toBe("release");
    git("switch", "-q", "main");
    expect(await gitToPull(ENV, repo)).not.toHaveProperty("isMain");
    git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
    expect(await gitToPull(ENV, repo)).toMatchObject({ isMain: true, base: "release" });
  });

  it("tells when there is no branch it could go into", async () => {
    git("switch", "-q", "main");
    await expect(gitToPull(ENV, repo)).rejects.toThrow("no other branch");
  });
});

describe("sending", () => {
  it("sends the commits and makes the pull request with gh, with all words as they are", async () => {
    callItGithub();
    commit("a.txt", "x\n", "change");
    const what = await gitToPull(ENV, repo);
    answers("https://github.com/test/shop/pull/7\n");
    const text = '- "quoted" $HOME `x`\n- Поиск';
    const title = '-- "Поиск" & %PATH%';
    expect(await send(wanted(what, { title, text, isDraft: true }))).toEqual({
      ...{ kind: "created", url: "https://github.com/test/shop/pull/7" },
    });
    expect(onServer("feature/new-search")).toBe(what.hash);
    const [{ command, args, cwd }, input] = gh.mock.calls[0];
    expect(command).toBe("gh");
    expect(cwd).toBeUndefined();
    expect(args).toEqual([
      ...["pr", "create", "--repo=github.com/test/shop", "--base=main", "--head=feature/new-search"],
      ...[`--title=${title}`, "--body-file=-", "--draft"],
    ]);
    expect(input).toBe(text);
  });

  it("sends nothing if an agent has committed since, or the other branch has moved", async () => {
    callItGithub();
    commit("a.txt", "x\n", "change");
    const what = await gitToPull(ENV, repo);
    commit("a.txt", "y\n", "by an agent");
    for (const how of ["push", "request", "both"] as const)
      expect(await send(wanted(what, { how }))).toEqual({ kind: "moved" });
    const now = await gitToPull(ENV, repo);
    git("update-ref", "refs/remotes/origin/main", now.hash);
    expect(await send(wanted(now))).toEqual({ kind: "moved" });
    expect(onServer("feature/new-search")).toBe("");
    expect(gh).not.toHaveBeenCalled();
  });

  it("only sends the commits", async () => {
    commit("a.txt", "x\n", "change");
    const what = await gitToPull(ENV, repo);
    expect(await send(wanted(what, { how: "push" }))).toEqual({ kind: "pushed" });
    expect(onServer("feature/new-search")).toBe(what.hash);
    expect(await gitToPull(ENV, repo)).toMatchObject({ unsent: 0, sent: what.hash, total: 1 });
    expect(gh).not.toHaveBeenCalled();
  });

  it("only makes the pull request for what the server has", async () => {
    callItGithub();
    commit("a.txt", "x\n", "change");
    git("push", "-q", "origin", "feature/new-search");
    const sent = git("rev-parse", "HEAD");
    commit("a.txt", "y\n", "stays here");
    const what = await gitToPull(ENV, repo);
    expect(what).toMatchObject({ sent, unsent: 1, total: 2 });
    expect(what.commits.map(({ isLocal }) => isLocal)).toEqual([true, undefined]);
    // What is shown before a pull request without a Push.
    const part = withoutPush(what);
    expect(part).toMatchObject({ hash: sent, total: 1, unsent: 0, commits: [{ subject: "change" }] });
    expect(part.files).toEqual([{ path: "a.txt", status: "M", lines: { added: 1, removed: 2 } }]);
    expect(firstWords(part)).toEqual({ title: "change", text: "" });
    answers("https://github.com/test/shop/pull/8\n");
    expect(await send(wanted(what, { how: "request" }))).toMatchObject({ kind: "created" });
    expect(onServer("feature/new-search")).toBe(sent);
    // Somebody else has sent something to it, which nobody has seen here.
    gitIn(server, "update-ref", "refs/heads/feature/new-search", "refs/heads/main");
    await expect(send(wanted(what, { how: "request" }))).rejects.toThrow("another state of this branch");
    expect(gh).toHaveBeenCalledTimes(1);
  });

  it("says that the commits are there if only the pull request has failed", async () => {
    callItGithub();
    commit("a.txt", "x\n", "change");
    answers("", "GraphQL: something is wrong", 1);
    const what = await gitToPull(ENV, repo);
    await expect(send(wanted(what))).rejects.toThrow(/on the server, but[\s\S]*something is wrong/);
    expect(onServer("feature/new-search")).toBe(what.hash);
  });

  it("opens the page with the same words without gh", async () => {
    callItGithub();
    commit("a.txt", "x\n", "change");
    const end = await send(wanted(await gitToPull(ENV, repo), { way: "page", title: "Поиск", text: "- a & b" }));
    expect(end).toMatchObject({ kind: "page", hasText: true });
    const url = new URL(end.kind === "page" ? end.url : "");
    expect(url.pathname).toBe("/test/shop/compare/main...feature/new-search");
    expect([url.searchParams.get("title"), url.searchParams.get("body")]).toEqual(["Поиск", "- a & b"]);
  });
});

describe("the way", () => {
  const way = () => gitPullWay(ENV, repo, "origin", "feature/new-search");

  it("is gh if it answers, with the pull request that is there already", async () => {
    callItGithub();
    answers("[]");
    expect(await way()).toEqual({ kind: "gh" });
    const own = { number: 3, title: "Search", url: "https://github.com/test/shop/pull/3" };
    answers(
      JSON.stringify([
        { ...own, number: 2, isCrossRepository: true },
        { ...own, isCrossRepository: false },
      ]),
    );
    expect(await way()).toEqual({ kind: "gh", open: own });
  });

  it("is the page of GitHub if gh is missing or not logged in, and says so", async () => {
    callItGithub();
    answers("", "spawn gh ENOENT", 1);
    expect(await way()).toMatchObject({ kind: "page", why: expect.stringContaining("not found") });
    answers("", "To get started with GitHub CLI, please run:  gh auth login", 4);
    expect(await way()).toMatchObject({ kind: "page", why: expect.stringContaining("not logged in") });
  });

  it("is what the server says after a Push elsewhere", async () => {
    expect(await way()).toEqual({ kind: "server" });
    expect(gh).not.toHaveBeenCalled();
    const told = "remote: To create a merge request, visit:\nremote:   https://gitlab.test/a/b/-/new?x=1\n";
    expect(pageIn(told, "gitlab.test")).toBe("https://gitlab.test/a/b/-/new?x=1");
    expect(pageIn(told, "other.test")).toBeUndefined();
  });
});

it("reads the address of a server", () => {
  const shop = { host: "github.com", name: "test/shop" };
  for (const url of [
    ...["https://github.com/test/shop.git", "https://me:secret@github.com/test/shop/", "git@github.com:test/shop.git"],
    ...["ssh://git@ssh.github.com:443/test/shop.git", "https://www.GitHub.com/test/shop"],
  ])
    expect(repoOf(url)).toEqual(shop);
  for (const folder of ["C:\\repos\\shop.git", "C:/repos/shop", "/srv/shop.git", "../shop", "file:///srv/shop"])
    expect(repoOf(folder)).toBeUndefined();
});

it("leaves a description out of an address that would get too long", () => {
  const page = { repo: { host: "github.com", name: "a/b" }, branch: "x#1", base: "main", title: "T" };
  const { url, hasText } = pullPage({ ...page, text: "я".repeat(3000) });
  expect(hasText).toBe(false);
  expect(url).toBe("https://github.com/a/b/compare/main...x%231?quick_pull=1&title=T");
});

it("begins with the words of the commits", () => {
  const one = (subject: string) => ({ hash: "", author: "", date: 0, subject });
  expect(firstWords({ branch: "fix/a", commits: [one("Fix it")], total: 1 })).toEqual({ title: "Fix it", text: "" });
  expect(firstWords({ branch: "fix/new-search", commits: [one("Later"), one("Before")], total: 2 })).toEqual({
    ...{ title: "New search", text: "- Before\n- Later" },
  });
});
