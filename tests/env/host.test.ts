import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { connect, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, extname, join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { host, TAB_VARIABLE, type TabProcesses } from "../../src/main/env/host";
import { exists } from "../../src/main/env/on-path";

/**
 * What every host keeps to (ADR-0010). Nothing here may be about one system: the same file runs in Windows and in Linux.
 * What only one of them does has tests of its own.
 */
const SCRIPTS = resolve(import.meta.dirname, "../../resources/shell");
const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-host-")));
const pids: number[] = [];
let processes: TabProcesses;

const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const gone = (pid: number) => vi.waitFor(() => expect(runs(pid)).toBe(false), 10_000);
/** For a moment after its start, up to 20 ms on a busy computer, Linux shows a process without its variables. */
const isInside = (all: TabProcesses, tab: string, pid: number) =>
  vi.waitFor(async () => expect(await all.inside(tab, [pid])).toHaveLength(1), 5000);

/** After a line of input it starts a program that does not depend on it, and names its number. */
const PARENT = `
process.stdin.once("data", () => {
  const { spawn } = require("node:child_process");
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore", windowsHide: true });
  child.unref();
  console.log(child.pid);
});
setInterval(() => {}, 1000);`;

function start(tab: string): ChildProcess & { pid: number } {
  const env = { ...process.env, [TAB_VARIABLE]: tab };
  const child = spawn(process.execPath, ["-e", PARENT], { env, windowsHide: true });
  if (child.pid === undefined) throw new Error("The program has not started.");
  pids.push(child.pid);
  return child as ChildProcess & { pid: number };
}

/** The number of the program below it. */
function below(child: ChildProcess): Promise<number> {
  return new Promise((done) => {
    child.stdout?.once("data", (text) => {
      const pid = Number(String(text));
      pids.push(pid);
      done(pid);
    });
    child.stdin?.write("\n");
  });
}

beforeAll(async () => {
  processes = host.tabProcesses(SCRIPTS);
  await processes.ready();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => {
  processes.dispose();
  for (const pid of pids.filter(runs)) process.kill(pid, "SIGKILL");
  rmSync(root, { recursive: true, force: true });
});

describe("the processes of the tabs", { timeout: 30_000 }, () => {
  it("end with the tab, also one whose parent has ended, and those of another tab go on", async () => {
    const [mine, another] = ["mine", "another"].map((tab) => {
      const child = start(tab);
      processes.add(tab, child.pid);
      return child;
    });
    await isInside(processes, "mine", mine.pid);
    const orphan = await below(mine);
    mine.kill("SIGKILL");
    await gone(mine.pid);
    expect(runs(orphan)).toBe(true);
    await processes.stop("mine");
    await gone(orphan);
    expect(runs(another.pid)).toBe(true);
    await processes.stop("another");
    await gone(another.pid);
  });

  it("do not go on without the core", async () => {
    const own = host.tabProcesses(SCRIPTS);
    await own.ready();
    const child = start("left");
    own.add("left", child.pid);
    await isInside(own, "left", child.pid);
    const program = await below(child);
    own.dispose();
    await Promise.all([gone(child.pid), gone(program)]);
  });

  it("are told apart from others, with the time of their start", async () => {
    const child = start("told");
    processes.add("told", child.pid);
    await isInside(processes, "told", child.pid);
    const [found, ...more] = await processes.inside("told", [process.pid, child.pid]);
    expect(more).toEqual([]);
    expect(found).toMatch(new RegExp(`^${child.pid}:\\d+$`));
    expect(await processes.inside("told", [child.pid])).toEqual([found]);
    expect(await processes.inside("nobody", [child.pid])).toEqual([]);
    expect(processes.wasLost("told")).toBe(false);
    await processes.stop("told");
    await gone(child.pid);
    expect(await processes.inside("told", [child.pid])).toEqual([]);
  });
});

describe("a process", { timeout: 60_000 }, () => {
  it("is known by its whole command line, until it has ended", async () => {
    const mark = `mark ${randomUUID()} я`;
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", mark], { windowsHide: true });
    const pid = child.pid ?? 0;
    pids.push(pid);
    // On Linux it has none for the first milliseconds.
    const line = await vi.waitFor(async () => {
      const told = await host.commandLine(pid);
      expect(told).not.toBeNull();
      return told;
    }, 10_000);
    expect(line).toContain(mark);
    // Nothing but a quote stands before the program.
    expect([0, 1]).toContain(line?.indexOf(process.execPath));
    child.kill("SIGKILL");
    await gone(pid);
    expect(await host.commandLine(pid)).toBeNull();
  });

  it("ends together with what it has started", async () => {
    const child = start("tree");
    const program = await below(child);
    host.endTree(child);
    await Promise.all([gone(child.pid), gone(program)]);
    // It has ended already, and its number may belong to another program.
    expect(() => host.endTree(child)).not.toThrow();
  });
});

describe("a channel", () => {
  const listen = (server: Server, name: string) =>
    new Promise<void>((done, failed) => {
      server.once("error", failed);
      server.listen(host.channel(name), done);
    });
  const close = (server: Server) => new Promise<void>((done) => server.close(() => done()));

  it("leads to the one server that listens there, and is free again after it", async () => {
    const name = `ade-test-${randomUUID()}`;
    const server = createServer((socket) => socket.end("hello"));
    await listen(server, name);
    const said = await new Promise<string>((done, failed) => {
      connect(host.channel(name))
        .once("data", (text) => done(String(text)))
        .once("error", failed);
    });
    expect(said).toBe("hello");
    await expect(listen(createServer(), name)).rejects.toMatchObject({ code: "EADDRINUSE" });
    await close(server);
    const next = createServer();
    await listen(next, name);
    await close(next);
  });
});

describe("links", () => {
  it("to a folder show what is in it, and the folder stays when they go", async () => {
    const [target, link] = [join(root, "target"), join(root, "папка link")];
    mkdirSync(target);
    await host.linkFolder(target, link);
    writeFileSync(join(target, "a.txt"), "a");
    expect(readFileSync(join(link, "a.txt"), "utf8")).toBe("a");
    expect(realpathSync(link)).toBe(target);
    await rm(link, { recursive: true });
    expect(existsSync(link)).toBe(false);
    expect(readFileSync(join(target, "a.txt"), "utf8")).toBe("a");
    await expect(host.linkFolder(target, target)).rejects.toThrow();
  });

  it("to a file follow its changes", async () => {
    const [target, link] = [join(root, "file.txt"), join(root, "link.txt")];
    writeFileSync(target, "before");
    expect(await host.linkFile(target, link)).toBe("link");
    writeFileSync(target, "after");
    expect(readFileSync(link, "utf8")).toBe("after");
  });
});

describe("programs", () => {
  it("are found on PATH by their name, and started by their whole path", () => {
    const folder = join(root, "bin");
    mkdirSync(folder);
    const file = join(folder, `ade-tool${extname(process.execPath)}`);
    writeFileSync(file, "", { mode: 0o755 });
    vi.stubEnv("PATH", [join(root, "not there"), folder].join(delimiter));
    expect(host.findProgram("ade-tool")).toBe(file);
    expect(host.startOf(["ade-tool", "a b", "--c"])).toEqual({ command: file, args: ["a b", "--c"] });
    expect(host.startOf([file, "x"])).toEqual({ command: file, args: ["x"] });
    expect(host.findProgram("ade-no-such-tool", ["some/where"])).toBeUndefined();
    expect(host.startOf(["ade-no-such-tool"])).toBeUndefined();
    // A path from the folder of the project says nothing: anybody may have put such a file there.
    expect(host.startOf(["./ade-tool"])).toBeUndefined();
  });

  it("include an editor or none, and the user has a folder", () => {
    const editor = host.editor();
    expect(editor === undefined || exists(editor)).toBe(true);
    expect(existsSync(host.home())).toBe(true);
  });
});

describe("the shells of the host", () => {
  it("can all be started in a folder", async () => {
    const shells = await host.shells();
    expect(shells.length).toBeGreaterThan(0);
    for (const { id, name, env } of shells) {
      expect(env).toBe(host.env);
      expect(name).not.toBe("");
      expect(await host.launch(id, root, SCRIPTS)).toMatchObject({ file: expect.stringMatching(/\S/), cwd: root });
    }
    await expect(host.launch("no such shell", root, SCRIPTS)).rejects.toThrow("no such shell");
  });
});
