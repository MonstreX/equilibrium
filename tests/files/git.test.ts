import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existingFiles, ignoredFiles, listFolder, readContent } from "../../src/main/files/browse";
import { placeOf, relativeTo } from "../../src/main/files/places";
import { gitCheckout } from "../../src/main/git/actions";
import { gitBranches } from "../../src/main/git/branches";
import { gitDiff, gitLines, gitLog, gitStatus, parseLines, parseStatus } from "../../src/main/git/git";
import { GitWatcher } from "../../src/main/git/watch";
import { GitWriter } from "../../src/main/git/write";
import { Store } from "../../src/main/store";
import { parsePatch } from "../../src/renderer/files/patch";
import type { Project } from "../../src/shared/types";

/** Nothing here is stopped. */
const NO_JOBS = {
  ready: async () => undefined,
  add: () => undefined,
  stop: async () => undefined,
  release: () => undefined,
};

let root: string;
let repo: string;
/** Settings of the user must not decide how these tests end. */
const env = {
  ...process.env,
  ...{ GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1" },
  ...{ GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@test" },
};
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, stdio: "pipe" }).toString();
const write = (name: string, text: string | Buffer) => writeFileSync(join(repo, name), text);

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ade-git-"));
  repo = join(root, "мой проект");
  mkdirSync(join(repo, "src"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  write("src/a.ts", "one\ntwo\nthree\n");
  write(".gitignore", "*.log\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  git("branch", "other");
  write("src/a.ts", "one\n2\nthree\n");
  git("commit", "-q", "-am", "second");
  write("src/a.ts", "one\n2\n3\n");
  write("src/новый [1].ts", "fresh\n");
  write("debug.log", "x");
});
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

describe("git", () => {
  it("tells the branch and the changes, also with unusual names", async () => {
    expect(await gitStatus("win", repo)).toEqual({
      isRepo: true,
      branch: "main",
      changes: [
        { path: "src/a.ts", status: "M" },
        { path: "src/новый [1].ts", status: "?" },
      ],
    });
  });

  it("counts the lines changed since the last commit, and has no number where there is nothing to count", async () => {
    // The new file is not known to git yet.
    expect(await gitLines("win", repo)).toEqual({ added: 1, removed: 1 });
    expect(await gitLines("win", root)).toBeUndefined();
    expect(parseLines(" 1 file changed, 12 insertions(+)\n")).toEqual({ added: 12, removed: 0 });
    expect(parseLines(" 2 files changed, 1 deletion(-)\n")).toEqual({ added: 0, removed: 1 });
    expect(parseLines("")).toBeUndefined();
  });

  it("names files from the project when it is a part of a repository", async () => {
    const inside = join(repo, "src");
    expect((await gitStatus("win", inside)).changes.map(({ path }) => path)).toEqual(["a.ts", "новый [1].ts"]);
    expect(parsePatch((await gitDiff("win", inside, null)).text).map(({ path }) => path)).toEqual([
      "a.ts",
      "новый [1].ts",
    ]);
  });

  it("knows which of the open files it ignores, also next to one it refuses to tell about", async () => {
    expect(await ignoredFiles("win", repo, ["src/a.ts", "debug.log", "gone.log"])).toEqual(["debug.log", "gone.log"]);
    expect(await ignoredFiles("win", repo, ["src/a.ts"])).toEqual([]);
    expect(await ignoredFiles("win", repo, [])).toEqual([]);
    expect(await ignoredFiles("win", repo, ["../outside.log", "debug.log"])).toEqual(["debug.log"]);
  });

  it("asks a submodule about the files in it", async () => {
    const whole = join(root, "whole");
    const run = (...args: string[]) => execFileSync("git", args, { cwd: whole, env, stdio: "pipe" });
    mkdirSync(whole);
    run("init", "-q", "-b", "main");
    run("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", repo, "lib");
    writeFileSync(join(whole, "lib/x.log"), "x");
    writeFileSync(join(whole, ".gitignore"), "*.tmp\n");
    const files = ["lib/x.log", "lib/src/a.ts", "a.tmp", "gone/b.tmp", ".gitignore"];
    expect(await ignoredFiles("win", whole, files)).toEqual(["lib/x.log", "a.tmp"]);
    // `git submodule` is a shell script, which is slow on Windows.
  }, 20_000);

  it("asks a repository of its own, also in a folder that the project ignores, as for the list", async () => {
    const outer = join(root, "outer");
    mkdirSync(join(outer, "own"), { recursive: true });
    for (const cwd of [outer, join(outer, "own")]) execFileSync("git", ["init", "-q"], { cwd, env, stdio: "pipe" });
    writeFileSync(join(outer, ".gitignore"), "own/\n");
    writeFileSync(join(outer, "own/.gitignore"), "*.log\n");
    for (const name of ["x.log", "a.ts"]) writeFileSync(join(outer, "own", name), "x");
    expect(await ignoredFiles("win", outer, ["own/x.log", "own/a.ts"])).toEqual(["own/x.log"]);
    const listed = await listFolder("win", outer, "own");
    expect(listed.filter(({ ignored }) => ignored).map(({ path }) => path)).toEqual(["own/x.log"]);
  });

  it("says that a folder is no repository", async () => {
    expect(await gitStatus("win", root)).toEqual({ isRepo: false, branch: null, changes: [] });
  });

  it("tells how far the branch is from the one it follows", () => {
    const read = (...lines: string[]) => parseStatus(`${["# branch.head main", ...lines].join("\0")}\0`, "");
    expect(read("# branch.ab +2 -11")).toEqual({ branch: "main", ahead: 2, behind: 11, changes: [] });
    expect(read("# branch.ab +0 -0")).toEqual({ branch: "main", changes: [] });
    // The name of a file says nothing about the branch.
    expect(read("? # branch.ab +3 -3")).toMatchObject({ changes: [{ path: "# branch.ab +3 -3" }] });
    expect(read("? # branch.ab +3 -3").ahead).toBeUndefined();
  });

  it("reads renamed files, conflicts and a commit without a branch", () => {
    const lines = [
      "# branch.oid 0123456789abcdef",
      "# branch.head (detached)",
      "2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts",
      "old name.ts",
      "u UU N... 100644 100644 100644 100644 aaa bbb ccc both.ts",
      "1 .D N... 100644 100644 000000 aaa aaa gone.ts",
    ];
    expect(parseStatus(`${lines.join("\0")}\0`, "")).toEqual({
      branch: "01234567",
      changes: [
        { path: "new name.ts", status: "R", oldPath: "old name.ts", staged: "all" },
        { path: "both.ts", status: "U" },
        { path: "gone.ts", status: "D" },
      ],
    });
  });

  it("calls a file deleted that is gone, whatever has been staged before", () => {
    const line = (kind: string, state: string, name: string) =>
      `${kind} ${state} N... 100644 100644 000000 aaa bbb ${kind === "2" ? "R100 " : ""}${name}`;
    const lines = [
      ...[line("1", "MD", "a.ts"), line("1", "AD", "b.ts"), line("1", "MM", "c.ts")],
      // Taken out of git, and then named to it again; and only taken out.
      ...[line("1", "DA", "again.ts"), line("1", "D.", "out.ts")],
      ...[line("2", "RD", "d.ts"), "old.ts", line("2", "CD", "e.ts"), "source.ts"],
    ];
    expect(parseStatus(`${lines.join("\0")}\0`, "").changes).toEqual([
      { path: "a.ts", status: "D", staged: "part" },
      { path: "b.ts", status: "D", staged: "part" },
      { path: "c.ts", status: "M", staged: "part" },
      { path: "again.ts", status: "A", staged: "part" },
      { path: "out.ts", status: "D", staged: "all" },
      { path: "d.ts", status: "D", oldPath: "old.ts", staged: "part" },
      { path: "e.ts", status: "D", staged: "part" },
    ]);
  });

  it("calls a file deleted that has been moved on the disk after a change was staged", () => {
    const moved = (name: string) => `2 .R N... 100644 100644 100644 aaa bbb R100 ${name}`;
    const staged = (state: string, name: string) => `1 ${state} N... 100644 100644 100644 aaa bbb ${name}`;
    const lines = [
      ...[staged("M.", "a.ts"), moved("new/a.ts"), "a.ts", moved("new/b.ts"), "b.ts", staged("A.", "b.ts")],
      // Something new has taken the old place.
      ...[staged("M.", "c.ts"), moved("new/c.ts"), "c.ts", "? c.ts"],
    ];
    const { changes } = parseStatus(`${lines.join("\0")}\0`, "");
    expect(Object.fromEntries(changes.map(({ path, status }) => [path, status]))).toEqual({
      ...{ "a.ts": "D", "new/a.ts": "R", "b.ts": "D", "new/b.ts": "R", "c.ts": "?", "new/c.ts": "R" },
    });
  });

  it("does not count the source of a copy as gone after the copy was moved", () => {
    const pair = (state: string, name: string, old: string) => [`2 ${state} N... 1 1 1 a b R100 ${name}`, old];
    const lines = [...pair("C.", "b.ts", "a.ts"), ...pair("R.", "e.ts", "d.ts")];
    const { changes } = parseStatus(
      [...lines, ...pair(".R", "c.ts", "b.ts"), ...pair(".R", "f.ts", "e.ts"), ""].join("\0"),
      "",
    );
    expect(changes).toEqual([
      { path: "b.ts", status: "D", staged: "part" },
      { path: "e.ts", status: "D", oldPath: "d.ts", staged: "part" },
      { path: "c.ts", status: "R", oldPath: "b.ts" },
      { path: "f.ts", status: "R", oldPath: "e.ts" },
    ]);
  });

  it("keeps what else git says of a file that has moved out of the project, in any order", () => {
    const pair = (state: string, name: string, old: string) => `2 ${state} N... 1 1 1 a b R100 ${name}\0${old}`;
    const read = (...lines: string[]) =>
      parseStatus(`${lines.join("\0")}\0`, "sub/").changes.map(({ path, status, oldPath }) => [path, status, oldPath]);
    const renamed = pair("R.", "sub/b.txt", "sub/o/a.txt");
    const movedOut = pair(".R", "z.txt", "sub/b.txt");
    expect(read(renamed, movedOut)).toEqual([["b.txt", "D", "o/a.txt"]]);
    expect(read(movedOut, renamed)).toEqual([["b.txt", "D", "o/a.txt"]]);
    const again = "1 .A N... 1 1 1 a b sub/m.txt";
    const stagedOut = pair("R.", "z.txt", "sub/m.txt");
    expect(read(again, stagedOut)).toEqual([["m.txt", "A", undefined]]);
    expect(read(stagedOut, again)).toEqual([["m.txt", "A", undefined]]);
    expect(read(stagedOut)).toEqual([["m.txt", "D", undefined]]);
  });

  it("knows repositories inside of the project, which are listed as a whole", () => {
    const lines = [
      "1 .M S.M. 160000 160000 160000 aaa aaa lib",
      "2 R. S... 160000 160000 160000 aaa aaa R100 new lib",
      "old lib",
      "1 .M N... 100644 100644 100644 aaa aaa Some file",
      "? nested/",
    ];
    expect(parseStatus(`${lines.join("\0")}\0`, "").changes).toEqual([
      { path: "lib", status: "M", dir: true },
      { path: "new lib", status: "R", oldPath: "old lib", dir: true, staged: "all" },
      { path: "Some file", status: "M" },
      { path: "nested/", status: "?", dir: true },
    ]);
  });

  it("lists the commits, the newest first", async () => {
    const commits = await gitLog("win", repo, 10);
    expect(commits.map(({ subject, author }) => [subject, author])).toEqual([
      ["second", "Test"],
      ["first", "Test"],
    ]);
    expect(await gitLog("win", repo, 1)).toHaveLength(1);
  });

  it("shows the changes of a commit and of a new file", async () => {
    const [last] = await gitLog("win", repo, 1);
    const [change] = parsePatch((await gitDiff("win", repo, last.hash)).text);
    expect(change.hunks[0].lines.map(({ kind, text }) => `${kind} ${text}`)).toEqual([
      ...["same one", "removed two", "added 2", "same three"],
    ]);
    const [fresh, ...others] = parsePatch((await gitDiff("win", repo, null, "src/новый [1].ts")).text);
    expect(others).toEqual([]);
    expect(fresh).toMatchObject({ path: "src/новый [1].ts", state: "added", hunks: [{ lines: [{ text: "fresh" }] }] });
  });

  it("does not lose changes when it goes to another branch", async () => {
    const writer = new GitWriter(NO_JOBS);
    expect((await gitBranches("win", repo)).branches.map(({ name }) => name)).toEqual(["main", "other"]);
    await expect(gitCheckout(writer, "win", repo, "other")).rejects.toThrow("src/a.ts");
    await expect(gitCheckout(writer, "win", repo, "--force")).rejects.toThrow("No such branch");
    expect((await gitStatus("win", repo)).branch).toBe("main");
  });

  it("notices a commit made elsewhere", async () => {
    const project = { id: "p", env: "win", path: repo } as Project;
    const store = new Store(join(root, "data"), () => undefined);
    const changed = vi.fn();
    const watcher = new GitWatcher(store, changed);
    await watcher.look(project);
    await watcher.look(project);
    expect(changed).not.toHaveBeenCalled();
    git("add", "src/a.ts");
    await watcher.look(project);
    expect(changed).toHaveBeenCalledExactlyOnceWith("p");
  });
});

describe("files of a project", () => {
  it("are listed folders first, with those git leaves out marked", async () => {
    expect(await listFolder("win", repo, "")).toEqual([
      { name: "src", path: "src", dir: true, ignored: false },
      { name: ".gitignore", path: ".gitignore", dir: false, ignored: false },
      { name: "debug.log", path: "debug.log", dir: false, ignored: true },
    ]);
  });

  it("are read as text, picture or something else", async () => {
    write("p.PNG", Buffer.from([1, 2]));
    write("b.bin", Buffer.from([65, 0, 66]));
    write("big.txt", "x".repeat(1_000_001));
    const read = (path: string) => readContent("win", repo, path);
    const version = createHash("sha256").update("*.log\n").digest("hex");
    expect(await read(".gitignore")).toEqual({ kind: "text", text: "*.log\n", size: 6, version, editable: true });
    expect(await read("p.PNG")).toEqual({ kind: "image", dataUrl: "data:image/png;base64,AQI=", size: 2 });
    expect(await read("b.bin")).toEqual({ kind: "binary", size: 3 });
    expect(await read("big.txt")).toEqual({ kind: "too-large", size: 1_000_001 });
    await expect(read("none")).rejects.toThrow("Could not open the file");
  });

  it("are found by what a program has printed", async () => {
    const full = join(repo, "src", "a.ts");
    const gitBash = `/${full[0].toLowerCase()}${full.slice(2).replaceAll("\\", "/")}`;
    expect(await existingFiles("win", repo, ["src/a.ts", "src", full, gitBash, "no.ts", "..\\none"])).toEqual([
      ...["src/a.ts", null, "src/a.ts", "src/a.ts", null, null],
    ]);
  });

  it("are not looked for on other computers", () => {
    expect(() => placeOf("win", "C:\\p", "\\\\server\\share\\a.txt")).toThrow("Network path");
    expect(() => placeOf("win", "C:\\p", "//server/share/a.txt")).toThrow("Network path");
    expect(placeOf("win", "\\\\nas\\p", "\\\\nas\\p\\a.txt")).toBe("\\\\nas\\p\\a.txt");
  });

  it("keep their names in WSL as they are", () => {
    expect(relativeTo("wsl:X", "/home/p", "/home/p/a\\b")).toBe("a\\b");
    expect(relativeTo("wsl:X", "/home/p", "/home/P/a")).toBeUndefined();
    expect(relativeTo("win", "C:\\P\\", "c:\\p\\a\\b")).toBe("a/b");
  });
});
