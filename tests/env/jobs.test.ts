import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { loadScript } from "../../src/main/env/paths";
import { Jobs } from "../../src/main/env/windows-jobs";

const SCRIPT = resolve(import.meta.dirname, "../../resources/shell/jobs.ps1");
const started: ChildProcess[] = [];
const jobs = new Jobs(SCRIPT);

afterAll(() => {
  jobs.dispose();
  for (const child of started) child.kill();
});

function start(command: string, args: string[]): ChildProcess {
  const child = spawn(command, args, { windowsHide: true });
  started.push(child);
  return child;
}

const ended = (child: ChildProcess) => new Promise<void>((done) => child.once("exit", () => done()));

/** Ids of the family found in a list of `id parent created`; the app has the id 1 and the shell the id 2. */
function family(...processes: string[]): string {
  const items = processes.map((line) => `[AdeJobs+Item]::new(${line.split(" ").join(", ")})`).join(", ");
  const script = `${loadScript(SCRIPT)}; $all = [Collections.Generic.List[AdeJobs+Item]]@(${items});
    ([AdeJobs]::Family($all, 2, 1) | ForEach-Object Id) -join ' '`;
  const shown = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { input: "", encoding: "utf8" });
  // The script itself first says that it is ready.
  return shown.replace("ready", "").trim();
}

describe("Jobs", { timeout: 30_000 }, () => {
  it("ends a process of the tab and leaves the other tabs alone", async () => {
    const [first, second] = [1, 2].map(() => start("ping.exe", ["-n", "60", "127.0.0.1"]));
    jobs.add("first", first.pid ?? 0);
    jobs.add("second", second.pid ?? 0);
    const end = ended(first);
    await jobs.stop("first");
    await end;
    expect(second.exitCode ?? second.signalCode).toBeNull();
    await jobs.stop("second");
    await ended(second);
  });

  it("knows which processes belong to a tab", async () => {
    const [own, other] = [1, 2].map(() => start("ping.exe", ["-n", "60", "127.0.0.1"]).pid ?? 0);
    jobs.add("mine", own);
    jobs.add("another", other);
    const script = `(Get-Process -Id ${own}).StartTime.ToFileTimeUtc()`;
    const time = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
    // A number no process can have must not end the helper, and all the tabs with it.
    expect(await jobs.inside("mine", [process.pid, own, other, 99_999_999_999])).toEqual([`${own}:${time}`]);
    expect(await jobs.inside("nobody", [own])).toEqual([]);
    // This program still holds the handle of the process it has started.
    const [child] = started.filter(({ pid }) => pid === own);
    const end = ended(child);
    child.kill();
    await end;
    expect(await jobs.inside("mine", [own])).toEqual([]);
    await Promise.all([jobs.stop("mine"), jobs.stop("another")]);
  });

  it("lets go of what goes on by itself, also when it ends", async () => {
    const own = new Jobs(SCRIPT);
    await own.ready();
    const child = start("ping.exe", ["-n", "60", "127.0.0.1"]);
    own.add("mine", child.pid ?? 0);
    expect(await own.inside("mine", [child.pid ?? 0])).toHaveLength(1);
    own.release("mine");
    expect(await own.inside("mine", [child.pid ?? 0])).toEqual([]);
    const helper = (own as unknown as { helper: ChildProcess }).helper;
    const end = ended(helper);
    own.dispose();
    await end;
    expect(child.exitCode ?? child.signalCode).toBeNull();
    child.kill();
  });

  it("answers two questions about one tab at the same time", async () => {
    const [first, second] = [1, 2].map(() => start("ping.exe", ["-n", "60", "127.0.0.1"]).pid ?? 0);
    jobs.add("both", first);
    jobs.add("both", second);
    const answers = await Promise.all([first, second].map((pid) => jobs.inside("both", [pid])));
    expect(answers.map((found) => found.map((line) => Number.parseInt(line, 10)))).toEqual([[first], [second]]);
    await jobs.stop("both");
  });

  it("knows whose programs have ended because the helper has failed", async () => {
    const own = new Jobs(SCRIPT);
    await own.ready();
    const child = start("ping.exe", ["-n", "60", "127.0.0.1"]);
    own.add("mine", child.pid ?? 0);
    await own.inside("mine", [child.pid ?? 0]);
    const end = ended(child);
    (own as unknown as { helper: ChildProcess }).helper.kill();
    await end;
    await vi.waitFor(() => expect(own.wasLost("mine")).toBe(true));
    expect(own.wasLost("another")).toBe(false);
    await expect(own.inside("mine", [1])).rejects.toThrow("failed");
    // A new shell in the tab has a new helper.
    await own.ready();
    own.add("mine", 1);
    expect(own.wasLost("mine")).toBe(false);
    own.dispose();
  });

  it("does not touch a process the app has not started itself", async () => {
    // Stands for a program that has got the number of a shell that has already ended.
    const parent = start("powershell.exe", [
      "-NoProfile",
      "-Command",
      "$p = Start-Process ping.exe '-n 60 127.0.0.1' -NoNewWindow -PassThru; \"id=$($p.Id)\"; $p.WaitForExit()",
    ]);
    const id = await new Promise<number>((done) => {
      parent.stdout?.on("data", (text) => {
        const found = String(text).match(/id=(\d+)/);
        if (found) done(Number(found[1]));
      });
    });
    jobs.add("foreign", id);
    await jobs.stop("foreign");
    expect(() => process.kill(id, 0)).not.toThrow();
    process.kill(id);
  });

  it("takes descendants, but not older processes that only name the same parent", () => {
    expect(family("1 0 10", "2 1 20", "3 2 30", "4 3 40", "5 2 15", "6 5 50", "7 1 60")).toBe("2 3 4");
  });

  it("takes nothing when the number of the shell belongs to somebody else", () => {
    expect(family("1 0 10", "2 9 20", "3 2 30")).toBe("");
    expect(family("1 0 10", "2 1 5", "3 2 30")).toBe("");
  });
});
