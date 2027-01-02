import { type ChildProcess, type ChildProcessByStdio, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import type { Writable } from "node:stream";
import { cleanEnv } from "./exec";
import { TAB_VARIABLE, type TabProcesses } from "./host-contract";

const numbersIn = (names: string[]) => names.filter((name) => /^\d+$/.test(name)).map(Number);
/** Empty for a process that has ended or belongs to another user. */
const told = (pid: number, name: string) => readFile(`/proc/${pid}/${name}`, "utf8").catch(() => "");
/** The name of the program may hold spaces and brackets, so the fields are counted after its last bracket. */
const fieldsOf = (stat: string) => stat.slice(stat.lastIndexOf(")") + 2).split(" ");
const PARENT = 1;
const START = 19;

function end(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // It has ended by itself.
  }
}

/** Those that carry the mark of the tab. A program that clears its variables gets away. */
async function marked(tab: string, pids: number[]): Promise<number[]> {
  const mark = `${TAB_VARIABLE}=${tab}`;
  const found = await Promise.all(pids.map(async (pid) => (await told(pid, "environ")).split("\0").includes(mark)));
  return pids.filter((pid, index) => found[index] && pid !== process.pid);
}

/**
 * Lives as long as the core, also if that is killed: then its input ends, and the programs of all tabs with it. A line of
 * it is a new tab, or with another word behind it one that has been stopped.
 */
const KEEPER = `trap "" HUP INT TERM
tabs=
while read -r tab gone; do
  rest=; for one in $tabs; do [ "$one" = "$tab" ] || rest="$rest $one"; done
  tabs=$rest; [ -n "$gone" ] || tabs="$tabs $tab"
done
find_marked() { for tab in $tabs; do grep -lzxF -- "${TAB_VARIABLE}=$tab" /proc/[0-9]*/environ 2>/dev/null; done | cut -d/ -f3; }
pids=$(find_marked); [ -z "$pids" ] && exit 0
kill -HUP $pids 2>/dev/null; kill -TERM $pids 2>/dev/null
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 0.1; pids=$(find_marked); [ -z "$pids" ] && exit 0
done
kill -KILL $pids 2>/dev/null`;

/** Every process started from a tab has inherited its mark. */
export class MarkedProcesses implements TabProcesses {
  private readonly tabs = new Set<string>();
  private keeper: ChildProcessByStdio<Writable, null, null> | undefined;

  async ready(): Promise<void> {
    this.keeper ??= this.start();
  }

  add(tab: string): void {
    this.keeper ??= this.start();
    if (!this.tabs.has(tab)) this.keeper.stdin.write(`${tab}\n`);
    this.tabs.add(tab);
  }

  async stop(tab: string): Promise<void> {
    const find = async () => marked(tab, numbersIn(await readdir("/proc")));
    let left = await find();
    for (const pid of left) for (const signal of ["SIGHUP", "SIGTERM"] as const) end(pid, signal);
    for (let attempt = 0; left.length > 0 && attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      left = await find();
    }
    for (const pid of left) end(pid, "SIGKILL");
    this.release(tab);
  }

  release(tab: string): void {
    if (this.tabs.delete(tab)) this.keeper?.stdin.write(`${tab} gone\n`);
  }

  /** The keeper takes nobody with it when it fails. */
  wasLost(): boolean {
    return false;
  }

  async inside(tab: string, pids: number[]): Promise<string[]> {
    const own = await marked(tab, pids);
    const starts = await Promise.all(own.map(async (pid) => fieldsOf(await told(pid, "stat"))[START]));
    return own.flatMap((pid, index) => (starts[index] ? [`${pid}:${starts[index]}`] : []));
  }

  dispose(): void {
    this.keeper?.stdin.end();
  }

  private start(): ChildProcessByStdio<Writable, null, null> {
    // In a session of its own: what ends the core must not end the keeper with it.
    const keeper = spawn("/bin/sh", ["-c", KEEPER], {
      ...{ env: cleanEnv({ [TAB_VARIABLE]: null }), detached: true },
      stdio: ["pipe", "ignore", "ignore"],
    });
    const lost = () => {
      if (this.keeper === keeper) this.keeper = undefined;
    };
    keeper.on("error", lost);
    keeper.on("exit", lost);
    keeper.stdin.on("error", (error) => console.error(`The keeper of the processes: ${error.message}`));
    for (const tab of this.tabs) keeper.stdin.write(`${tab}\n`);
    return keeper;
  }
}

/** `null` also for a process that has ended and whose parent has not asked about it yet. */
export async function commandLine(pid: number): Promise<string | null> {
  const line = await readFile(`/proc/${pid}/cmdline`, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ESRCH") return "";
    throw error;
  });
  return line ? line.replace(/\0$/, "").replaceAll("\0", " ") : null;
}

/** By their parents as they are now: whose parent has ended is not found any more. */
export function endTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const children = new Map<number, number[]>();
  for (const pid of numbersIn(readdirSync("/proc"))) {
    try {
      const parent = Number(fieldsOf(readFileSync(`/proc/${pid}/stat`, "utf8"))[PARENT]);
      children.set(parent, [...(children.get(parent) ?? []), pid]);
    } catch {
      // It has ended meanwhile.
    }
  }
  const tree = [child.pid];
  for (const pid of tree) tree.push(...(children.get(pid) ?? []));
  for (const pid of tree) end(pid, "SIGKILL");
}
