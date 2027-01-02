import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { host, type TabProcesses } from "../../src/main/env/host";
import { gitCheckout } from "../../src/main/git/actions";
import { gitBranches } from "../../src/main/git/branches";
import { gitStatus } from "../../src/main/git/git";
import { GitWriter } from "../../src/main/git/write";

const ENV = process.platform === "win32" ? "win" : "linux";
let root: string;
let repo: string;
let writer: GitWriter;
let jobs: TabProcesses;
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString().trim();
const put = (name: string, text: string) => writeFileSync(join(repo, name), text);
const lock = () => join(repo, ".git", "index.lock");
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

beforeAll(() => {
  // Neither the settings of the user nor the program that keeps their logins take part.
  vi.stubEnv("GIT_CONFIG_GLOBAL", ENV === "win" ? "NUL" : "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  root = mkdtempSync(join(tmpdir(), "ade-git-write-"));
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
  git("config", "user.name", "Test");
  git("config", "user.email", "t@test");
  git("config", "core.autocrlf", "false");
  put("a.txt", "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
});

const commit = (text: string) =>
  writer.run(ENV, repo, (write) =>
    write(["commit", "--allow-empty", "--cleanup=whitespace", "-F", "-"], { input: text, canStop: true }),
  );

it("does one thing after another in a repository, also after a failure", async () => {
  const order: string[] = [];
  const one = writer.run(ENV, repo, async (write) => {
    order.push("one begins");
    await write(["commit", "--allow-empty", "-m", "one"]);
    await pause(100);
    order.push("one ends");
    throw new Error("no luck");
  });
  const two = writer.run(ENV, repo, async () => order.push("two"));
  await expect(one).rejects.toThrow("no luck");
  await two;
  expect(order).toEqual(["one begins", "one ends", "two"]);
});

it("keeps the order in which things were asked for", async () => {
  const order: number[] = [];
  const all = Array.from({ length: 40 }, (_, index) => writer.run(ENV, repo, async () => order.push(index)));
  await Promise.all(all);
  expect(order).toEqual(all.map((_, index) => index));
});

it("does one thing after another also for two projects in one repository", async () => {
  const inside = join(repo, "inside");
  mkdirSync(inside);
  let running = 0;
  let most = 0;
  const one = async () => {
    most = Math.max(most, ++running);
    await pause(30);
    running--;
  };
  await Promise.all([repo, inside, repo, inside].map((path) => writer.run(ENV, path, one)));
  expect(most).toBe(1);
});

it("stops at once what has only been asked for", async () => {
  const done: string[] = [];
  const asked = writer.run(ENV, repo, async (write) => {
    await write(["commit", "--allow-empty", "-m", "no"], { canStop: true });
    done.push("went on");
  });
  const [end] = await Promise.all([asked.catch((error: Error) => error.message), writer.stop(ENV, repo)]);
  expect(end).toBe("Stopped.");
  expect(done).toEqual([]);
  await commit("after");
  expect(git("log", "-1", "--format=%s")).toBe("after");
});

it("passes a text as it is, with the lines that begin with a hash", async () => {
  await commit('Заголовок\n\n#5 stays, "quotes" and $HOME, too\n');
  expect(git("log", "-1", "--format=%B")).toBe('Заголовок\n\n#5 stays, "quotes" and $HOME, too');
});

it("waits a moment for another program that holds the repository", async () => {
  writeFileSync(lock(), "");
  const adding = writer.run(ENV, repo, (write) => write(["add", "."]));
  put("b.txt", "b\n");
  setTimeout(() => rmSync(lock()), 300);
  await adding;
  expect(git("status", "--porcelain")).toBe("A  b.txt");
});

it("says that the repository is held, and never takes the lock away", async () => {
  writeFileSync(lock(), "");
  put("b.txt", "b\n");
  await expect(writer.run(ENV, repo, (write) => write(["add", "."]))).rejects.toThrow(
    /Another program[\s\S]*index\.lock/,
  );
  expect(existsSync(lock())).toBe(true);
});

it("shows all that a hook says when it refuses", async () => {
  writeFileSync(join(repo, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho first\necho second >&2\nexit 1\n", {
    mode: 0o755,
  });
  await expect(commit("no")).rejects.toThrow(/^first\nsecond$/);
});

it("stops a long command with what it has started, and what waits behind it", async () => {
  const [begun, ended] = [join(root, `begun ${count}`), join(root, `ended ${count}`)].map((path) =>
    path.replaceAll("\\", "/"),
  );
  const hook = `#!/bin/sh\necho > "${begun}"\nsleep 3\necho > "${ended}"\n`;
  writeFileSync(join(repo, ".git", "hooks", "pre-commit"), hook, { mode: 0o755 });
  const [slow, next] = [commit("slow"), commit("next")].map((call) => call.catch((error: Error) => error.message));
  await vi.waitFor(() => expect(existsSync(begun)).toBe(true), 5000);
  const from = Date.now();
  await writer.stop(ENV, repo);
  expect(await slow).toBe("Stopped.");
  expect(await next).toBe("Stopped.");
  expect(Date.now() - from).toBeLessThan(2500);
  await pause(3000);
  expect(existsSync(ended)).toBe(false);
  expect(existsSync(lock())).toBe(false);
  expect(git("log", "--format=%s")).toBe("first");
  // The next one is not stopped with them.
  rmSync(join(repo, ".git", "hooks", "pre-commit"));
  await commit("after");
  expect(git("log", "-1", "--format=%s")).toBe("after");
}, 20_000);

it("does not wait for a login nobody can see, and says how to do it", async () => {
  const server = createServer((_, response) =>
    response.writeHead(401, { "WWW-Authenticate": 'Basic realm="here"' }).end(),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  git("remote", "add", "origin", `http://127.0.0.1:${(server.address() as AddressInfo).port}/x.git`);
  await expect(writer.run(ENV, repo, (write) => write(["fetch"], { canStop: true }))).rejects.toThrow(
    /git fetch[\s\S]*could not read Username/,
  );
  server.close();
});

it("writes only in a repository", async () => {
  const empty = mkdtempSync(join(root, "empty"));
  await expect(writer.run(ENV, empty, (write) => write(["add", "."]))).rejects.toThrow("not a git repository");
});

it("switches to a branch that is there, and keeps what git would lose", async () => {
  git("branch", "other");
  await gitCheckout(writer, ENV, repo, "other");
  expect(git("branch", "--show-current")).toBe("other");
  await expect(gitCheckout(writer, ENV, repo, "nothing")).rejects.toThrow("No such branch: nothing");
  expect((await gitBranches(ENV, repo)).branches).toHaveLength(2);
});

it("tells of each file whether all of it, a part or nothing goes into the next commit", async () => {
  for (const name of ["all.txt", "part.txt", "none.txt", "gone.txt", "left.txt", "old.txt"]) put(name, `${name}\n`);
  git("add", ".");
  git("commit", "-q", "-m", "files");
  for (const name of ["all.txt", "part.txt", "none.txt"]) put(name, "changed\n");
  git("add", "all.txt", "part.txt");
  put("part.txt", "changed again\n");
  git("rm", "-q", "gone.txt");
  git("rm", "-q", "--cached", "left.txt");
  git("mv", "old.txt", "new name.txt");
  put("fresh.txt", "fresh\n");
  put("added.txt", "added\n");
  git("add", "added.txt");
  const { changes } = await gitStatus(ENV, repo);
  expect(
    Object.fromEntries(changes.map(({ path, status, staged }) => [path, `${status} ${staged ?? "none"}`])),
  ).toEqual({
    ...{ "all.txt": "M all", "part.txt": "M part", "none.txt": "M none", "gone.txt": "D all" },
    // Out of the index, but still on the disk: a half of both.
    "left.txt": "? part",
    ...{ "new name.txt": "R all", "fresh.txt": "? none", "added.txt": "A all" },
  });
});

it("knows a file with a conflict, which is not ready for a commit", async () => {
  git("switch", "-q", "-c", "other");
  put("a.txt", "theirs\n");
  git("commit", "-q", "-am", "theirs");
  git("switch", "-q", "main");
  put("a.txt", "ours\n");
  git("commit", "-q", "-am", "ours");
  await expect(writer.run(ENV, repo, (write) => write(["merge", "--no-edit", "other"]))).rejects.toThrow("CONFLICT");
  expect((await gitStatus(ENV, repo)).changes).toEqual([{ path: "a.txt", status: "U" }]);
});
