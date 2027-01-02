import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existingFiles, ignoredFiles, listFolder, readContent } from "../../src/main/files/browse";
import { gitBranches } from "../../src/main/git/branches";
import { gitDiff, gitLog, gitStatus } from "../../src/main/git/git";
import { FileDesk } from "../../src/main/ipc/files";
import { Store } from "../../src/main/store";
import { parsePatch } from "../../src/renderer/files/patch";
import { statusOf } from "../../src/renderer/files/status";
import type { FileTab, Project, TerminalTab } from "../../src/shared/types";

let root: string;
let repo: string;
const env = {
  ...process.env,
  ...{ GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1" },
  ...{ GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@test" },
};
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, env, stdio: "pipe" }).toString();
const write = (name: string, text: string) => writeFileSync(join(repo, name), text);
const paths = (text: string) => parsePatch(text).map(({ path }) => path);

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ade-unusual-"));
});
beforeEach(() => {
  repo = mkdtempSync(join(root, "repo-"));
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
});
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

describe("git", () => {
  it("shows every new file, however many there are", async () => {
    for (let index = 0; index < 60; index++) write(`new${index}.txt`, `text ${index}\n`);
    write("empty.txt", "");
    const { text, cut, hidden } = await gitDiff("win", repo, null);
    expect({ cut, hidden }).toEqual({ cut: false, hidden: 0 });
    const files = parsePatch(text);
    expect(files).toHaveLength(61);
    expect(files.every(({ state }) => state === "added")).toBe(true);
    expect(files.find(({ path }) => path === "new59.txt")?.hunks[0].lines[0].text).toBe("text 59");
  });

  it("says when a diff is not shown to its end", async () => {
    write("big.txt", "a long line of text\n".repeat(200_000));
    write("small.txt", "small\n");
    const fresh = await gitDiff("win", repo, null);
    expect({ cut: fresh.cut, hidden: fresh.hidden }).toEqual({ cut: true, hidden: 1 });
    git("add", ".");
    git("commit", "-q", "-m", "big");
    const commit = await gitDiff("win", repo, git("rev-parse", "HEAD").trim());
    expect(commit.cut).toBe(true);
    expect(commit.text.length).toBeGreaterThan(1_000_000);
    expect(commit.text.endsWith("\n")).toBe(true);
  });

  it("does not put new files behind a change that is cut", async () => {
    write("big.txt", "");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    write("big.txt", "\u0431\u0443\u043a\u0432\u044b\n".repeat(300_000));
    for (const name of ["new1.txt", "new2.txt"]) write(name, "new\n");
    const { text, cut, hidden } = await gitDiff("win", repo, null);
    expect({ cut, hidden }).toEqual({ cut: true, hidden: 2 });
    const [big, ...others] = parsePatch(text);
    expect(others).toEqual([]);
    expect(big.hunks[0].lines.every((line) => line.kind === "added")).toBe(true);
  });

  it("does not write the index when files have only got another time", async () => {
    for (const name of ["a.txt", "b.txt"]) write(name, "one\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    utimesSync(join(repo, "a.txt"), 1_700_000_000, 1_700_000_000);
    write("b.txt", "two\n");
    const index = () => statSync(join(repo, ".git", "index"), { bigint: true }).mtimeNs;
    const before = index();
    expect(paths((await gitDiff("win", repo, null)).text)).toEqual(["b.txt"]);
    await gitStatus("win", repo);
    expect(index()).toBe(before);
  });

  it("names new files that cannot be read instead of showing them empty", async () => {
    write("a.txt", "a\n");
    write("held.txt", "important\n");
    // As a program does that lets nobody else open its file.
    const script = "$f=[IO.File]::Open($env:HELD,'Open','Read','None'); 'held'; [Console]::In.ReadLine() | Out-Null";
    const holder = spawn("powershell.exe", ["-NoProfile", "-Command", script], {
      env: { ...process.env, HELD: join(repo, "held.txt") },
    });
    try {
      await new Promise((ready) => holder.stdout.once("data", ready));
      const { text, unread } = await gitDiff("win", repo, null);
      expect({ paths: paths(text), unread }).toEqual({ paths: ["a.txt"], unread: ["held.txt"] });
    } finally {
      const ended = new Promise((done) => holder.once("exit", done));
      holder.stdin.end("\n");
      await ended;
    }
    expect(paths((await gitDiff("win", repo, null)).text)).toEqual(["a.txt", "held.txt"]);
  });

  it("lists a file that has moved out of the project as removed", async () => {
    mkdirSync(join(repo, "sub"));
    for (const name of ["sub/a.txt", "sub/b.txt"]) write(name, `text of ${name}\n`);
    git("add", ".");
    git("commit", "-q", "-m", "first");
    git("mv", "sub/a.txt", "a.txt");
    const { changes } = await gitStatus("win", join(repo, "sub"));
    expect(changes).toEqual([{ path: "a.txt", status: "D", staged: "all" }]);
    expect(parsePatch((await gitDiff("win", join(repo, "sub"), null, "a.txt")).text)).toMatchObject([
      { path: "a.txt", state: "removed" },
    ]);
  });

  it("tells about a repository whose data are missing", async () => {
    write(".git-copy", "");
    const broken = join(repo, "broken");
    mkdirSync(broken);
    writeFileSync(join(broken, ".git"), `gitdir: ${join(root, "nowhere")}\n`);
    await expect(gitStatus("win", broken)).rejects.toThrow("nowhere");
  });

  it("reads the names of commits whatever encoding the user has set", async () => {
    write("a.txt", "a\n");
    git("add", ".");
    git("commit", "-q", "-m", "\u0442\u0435\u0441\u0442");
    git("config", "i18n.logOutputEncoding", "cp1251");
    expect((await gitLog("win", repo, 1))[0].subject).toBe("\u0442\u0435\u0441\u0442");
  });

  it("shows the first commit whatever the user's settings are", async () => {
    write("a.txt", "a\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    git("config", "log.showRoot", "false");
    expect(paths((await gitDiff("win", repo, git("rev-parse", "HEAD").trim())).text)).toEqual(["a.txt"]);
  });

  it("does not take a broken repository for a folder without one", async () => {
    write("a.txt", "a\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    write(".git/config", "[broken\n");
    await expect(gitStatus("win", repo)).rejects.toThrow("bad config");
    await expect(gitLog("win", repo, 10)).rejects.toThrow("bad config");
  });

  it("has no commits before the first one", async () => {
    expect(await gitLog("win", repo, 10)).toEqual([]);
    expect(await gitStatus("win", repo)).toMatchObject({ isRepo: true, branch: "main" });
  });

  it("gives branches their own names next to tags with the same ones", async () => {
    write("a.txt", "a\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    git("tag", "main");
    expect(await gitBranches("win", repo)).toEqual({
      branches: [{ name: "main", current: true, hash: git("rev-parse", "HEAD").trim() }],
      remotes: [],
    });
  });

  it("lists commits also when the user wants to see signatures", async () => {
    write("a.txt", "a\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    git("config", "log.showSignature", "true");
    const [commit] = await gitLog("win", repo, 10);
    expect(commit).toMatchObject({ subject: "first", author: "Test" });
    expect(paths((await gitDiff("win", repo, commit.hash)).text)).toEqual(["a.txt"]);
  });

  it("shows a renamed file as renamed and one taken out of the index once", async () => {
    write("old.txt", "one\ntwo\nthree\nfour\n");
    write("kept.txt", "kept\n");
    git("add", ".");
    git("commit", "-q", "-m", "first");
    git("mv", "old.txt", "new.txt");
    git("rm", "-q", "--cached", "kept.txt");
    const { changes } = await gitStatus("win", repo);
    expect(changes).toEqual([
      { path: "kept.txt", status: "?", staged: "part" },
      { path: "new.txt", status: "R", oldPath: "old.txt", staged: "all" },
    ]);
    const [file, ...others] = parsePatch((await gitDiff("win", repo, null, "new.txt")).text);
    expect(others).toEqual([]);
    expect(file).toMatchObject({ path: "new.txt", oldPath: "old.txt", state: "renamed" });
  });
});

describe("ignored files", () => {
  it("are found without obeying settings that lie among the files of the project", async () => {
    const marker = join(root, "ran").replaceAll("\\", "/");
    for (const folder of ["docs/objects", "docs/refs/heads"]) mkdirSync(join(repo, folder), { recursive: true });
    write("docs/HEAD", "ref: refs/heads/main\n");
    const set = (name: string, value: string) => git("config", "-f", "docs/config", name, value);
    set("core.repositoryformatversion", "0");
    set("core.bare", "false");
    set("core.worktree", ".");
    set("core.fsmonitor", `touch '${marker}'; true`);
    write("docs/a.md", "a");
    write("docs/a.log", "a");
    write(".gitignore", "*.log\n");
    await ignoredFiles("win", repo, ["docs/a.md", "docs/a.log"]);
    expect((await listFolder("win", repo, "docs")).map(({ name }) => name)).toContain("a.md");
    expect(existsSync(marker)).toBe(false);
  });

  it("are not mixed up with those git knows, however their names are spelled", async () => {
    mkdirSync(join(repo, "src"));
    write(".gitignore", "*.log\n");
    write("src/keep.log", "kept");
    write("src/other.log", "left out");
    git("add", "-f", "src/keep.log");
    const files = ["src/keep.log", "src/KEEP.log", "SRC/Keep.log", "SRC/Other.log"];
    expect(await ignoredFiles("win", repo, files)).toEqual(["SRC/Other.log"]);
  });
});

describe("files behind links", () => {
  it("are read inside of the computer but not on another one", async () => {
    mkdirSync(join(repo, "real"));
    write("real/a.txt", "behind\n");
    symlinkSync(join(repo, "real"), join(repo, "linked"), "junction");
    expect(await readContent("win", repo, "linked/a.txt")).toMatchObject({ text: "behind\n" });
    expect((await listFolder("win", repo, "")).find(({ name }) => name === "linked")?.dir).toBe(true);
    // Needs the developer mode of Windows. A name with `.invalid` never exists.
    symlinkSync("\\\\ade-test.invalid\\share", join(repo, "far"), "dir");
    await expect(readContent("win", repo, "far/a.txt")).rejects.toThrow("Network path not opened");
    expect((await listFolder("win", repo, "")).find(({ name }) => name === "far")?.dir).toBe(false);
    expect(await existingFiles("win", repo, ["far/a.txt"])).toEqual([null]);
  });

  it("are not looked for on another computer to learn whether git ignores them", async () => {
    const host = mkdtempSync(join(root, "host-"));
    execFileSync("git", ["init", "-q"], { cwd: host, env, stdio: "pipe" });
    writeFileSync(join(host, ".gitignore"), "*.log\n");
    write(".gitignore", "*.log\n");
    symlinkSync(host, join(repo, "near"), "junction");
    // This computer under its name in the network.
    symlinkSync(`\\\\localhost\\${host.replace(":", "$")}`, join(repo, "net"), "dir");
    const files = ["net/a.log", "near/a.log", "a.log"];
    expect(await ignoredFiles("win", repo, files)).toEqual(["near/a.log", "a.log"]);
  });

  it("are missing without an error only when they are gone", async () => {
    expect(await listFolder("win", repo, "gone")).toEqual([]);
    await expect(listFolder("win", join(repo, "gone"), "")).rejects.toThrow("Project folder not found");
    write("a.txt", "a");
    await expect(listFolder("win", repo, "a.txt")).rejects.toThrow("Could not open the folder");
  });
});

describe("FileDesk", () => {
  function open() {
    const store = new Store(mkdtempSync(join(root, "data-")), () => undefined);
    const project = { id: "p", env: "win", path: repo } as Project;
    const terminal = {
      id: "t",
      projectId: "p",
      kind: "terminal",
      shell: "cmd",
      cwd: join(repo, "part"),
    } as TerminalTab;
    store.update((state) => {
      state.projects.push(project);
      state.tabs.push(terminal);
    });
    return { store, desk: new FileDesk(store) };
  }

  it("calls a file that git ignores deleted only if it is gone", async () => {
    mkdirSync(join(repo, "old"));
    for (const name of [".env", "gone.env", "old/a.txt", "staged.txt"]) write(name, `${name}\n`);
    git("add", ".");
    git("commit", "-qm", "first");
    write(".gitignore", "*.env\n");
    git("rm", "-q", "--cached", ".env", "gone.env");
    rmSync(join(repo, "gone.env"));
    git("mv", "old/a.txt", "a.txt");
    write("staged.txt", "changed\n");
    git("add", "staged.txt");
    rmSync(join(repo, "staged.txt"));
    const { store, desk } = open();
    // The last two in the spelling of a program that has named them.
    const paths = [".env", "gone.env", "old/a.txt", "staged.txt", ".ENV", "GONE.env", "link.env"];
    symlinkSync(join(repo, "nowhere"), join(repo, "link.env"), "file");
    store.update(({ tabs }) => {
      tabs.push(...paths.map((path) => ({ id: path, projectId: "p", kind: "file", path }) as FileTab));
    });
    const status = await desk.handlers().gitStatus("p");
    expect(paths.map((path) => statusOf(status, path, { anyCase: true }))).toEqual(["!", "D", "D", "D", "!", "D", "!"]);
    store.flush();
  });

  it("counts names in a terminal from the folder of its shell first", async () => {
    mkdirSync(join(repo, "part"));
    write("part/a.ts", "");
    write("a.ts", "");
    write("root.ts", "");
    const { existingFiles: find } = open().desk.handlers();
    expect(await find("t", ["a.ts", "root.ts", "none.ts"])).toEqual(["part/a.ts", "root.ts", null]);
  });

  it("opens a file in one tab, however it is named", () => {
    const { store, desk } = open();
    const { openFile } = desk.handlers();
    const tab = openFile("p", "src/a.ts");
    expect(openFile("p", join(repo, "src", "a.ts")).id).toBe(tab.id);
    expect(openFile("p", "./SRC/a.ts").id).toBe(tab.id);
    expect(store.state.tabs.filter(({ kind }) => kind === "file")).toHaveLength(1);
  });

  it("says that a file to show in the Explorer is gone", async () => {
    write("a.txt", "a");
    const { desk } = open();
    expect(readFileSync(await desk.placeOnDisk("p", "a.txt"), "utf8")).toBe("a");
    await expect(desk.placeOnDisk("p", "gone.txt")).rejects.toThrow("File not found");
  });
});
