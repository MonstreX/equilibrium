import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { run } from "../../src/main/env/exec";
import { holderOf, nameOf } from "../../src/main/env/holder";
import { type Holder, host, TAB_VARIABLE } from "../../src/main/env/host";
import { heldInLinux } from "../../src/main/env/linux-holder";

const root = mkdtempSync(join(tmpdir(), "ade-holder-"));
const started: ChildProcess[] = [];
afterAll(() => {
  for (const child of started) child.kill();
  rmSync(root, { recursive: true, force: true });
});

const holderWith = (...files: [file: string, title?: string][]): Holder => ({
  isOwn: false,
  programs: files.map(([file, title = ""], index) => ({ pid: index + 1, file, title, line: file })),
});

/** The system cuts such a name in its own list. */
const LONG = "a-terminal-with-a-long-name";

/** A program that has the file for itself. Only Linux needs a lock for that: there anybody may open a file. */
function hold(file: string, vars: Record<string, string> = {}): ChildProcess {
  const open = "require('fs').openSync(process.argv[1], 'r+'); console.log('open'); setInterval(() => {}, 1000)";
  const locker = join(root, LONG);
  if (process.platform !== "win32") copyFileSync("/usr/bin/flock", locker);
  const [command, args] =
    process.platform === "win32"
      ? [process.execPath, ["-e", open, file]]
      : [locker, [file, "sh", "-c", "echo open; exec sleep 60"]];
  const child = spawn(command, args, { env: { ...process.env, ...vars }, windowsHide: true });
  started.push(child);
  return child;
}
const isOpen = (child: ChildProcess) => new Promise((done) => child.stdout?.once("data", done));

describe("who holds a file", { timeout: 30_000 }, () => {
  it("is told with those that have started it, until it lets go", async () => {
    const file = join(root, "a файл & (1) '$x'.lock");
    writeFileSync(file, "");
    expect(await holderOf(host.env, file)).toBeUndefined();
    const child = hold(file, { [TAB_VARIABLE]: "a-tab" });
    await isOpen(child);
    const holder = await holderOf(host.env, file);
    expect(holder?.programs.map(({ pid }) => pid)).toContain(child.pid);
    expect(holder?.programs.map(({ pid }) => pid)).toContain(process.pid);
    const [first] = holder?.programs ?? [];
    expect(first.line).toContain(process.platform === "win32" ? "openSync" : LONG);
    if (process.platform !== "win32") expect(first.file).toBe(LONG);
    // Node may call itself in another way than its file.
    const own = holder?.programs.find(({ pid }) => pid === process.pid);
    expect(own?.file).toBe(basename(process.execPath));
    // This process stands for the core.
    expect(holder?.isOwn).toBe(true);
    const end = new Promise((done) => child.once("exit", done));
    child.kill();
    await end;
    await vi.waitFor(async () => expect(await holderOf(host.env, file)).toBeUndefined(), 10_000);
  });

  it("stays unknown for a file that is not there, and if the look fails", async () => {
    expect(await holderOf(host.env, join(root, "none.lock"))).toBeUndefined();
    const told = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const look = host.heldBy;
    // `sh` could be done in this time, so there a program that never ends stands for it.
    const forever = () => run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeout: 300 });
    vi.spyOn(host, "heldBy").mockImplementationOnce((file) =>
      process.platform === "win32" ? look(file, 1) : heldInLinux(file, forever),
    );
    expect(await holderOf(host.env, "any")).toBeUndefined();
    expect(told.mock.calls).toEqual([["Could not find out who holds any: it said nothing, or not in time"]]);
    vi.restoreAllMocks();
  });
});

describe("the name of the holder", () => {
  const AGENT = /^codex/;

  it("is that of the program the user sees, not of what stands between", () => {
    const shells: [string, string?][] = [
      ["codex.exe"],
      ["node.exe", "Node.js"],
      ["cmd.exe", "Windows Command Processor"],
    ];
    expect(nameOf(holderWith(...shells, ["Code.exe", "Visual Studio Code"], ["explorer.exe"]), AGENT)).toBe(
      "Visual Studio Code",
    );
    expect(nameOf(holderWith(["codex"], ["bash"], ["tmux: server"], ["konsole"]), AGENT)).toBe("konsole");
    expect(nameOf(holderWith(["codex.exe"], ["Codex.exe", "Codex"]), AGENT)).toBe("Codex");
  });

  it("is missing if there are only shells", () => {
    const wsl = ["codex", "node", "bash", "Relay(1)", "SessionLeader", "init-systemd(Ub", "init(Ubuntu)"];
    expect(nameOf(holderWith(...wsl.map((file): [string] => [file])), AGENT)).toBeUndefined();
    // The files of these are not called as their commands.
    const linked = ["codex", "busybox", "ksh93", "mksh", "screen-5.0.0"];
    expect(nameOf(holderWith(...linked.map((file): [string] => [file])), AGENT)).toBeUndefined();
    expect(
      nameOf(holderWith(["codex.exe"], ["bash.exe"], ["explorer.exe", "Windows Explorer"]), AGENT),
    ).toBeUndefined();
  });
});
