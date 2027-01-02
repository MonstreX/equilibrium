import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { cleanEnv } from "./exec";
import type { TabProcesses } from "./host-contract";
import { loadScript } from "./paths";

const ANSWER_TIMEOUT = 8000;
const START_TIMEOUT = 5000;

/**
 * Windows processes of the tabs, each tab in its own job object (see `resources/shell/jobs.ps1`).
 * Windows itself cannot name the descendants of a process once their parents have exited.
 */
export class Jobs implements TabProcesses {
  private readonly tabs = new Set<string>();
  /** Tabs whose programs have ended together with the helper. */
  private readonly lost = new Set<string>();
  /** Questions without an answer, by their numbers. */
  private readonly waiting = new Map<number, (rest?: string[]) => void>();
  private questions = 0;
  private helper: ChildProcessWithoutNullStreams | undefined;
  private started: Promise<void> = Promise.resolve();

  constructor(private readonly script: string) {
    // The start takes about a second, so it happens before the first shell.
    this.helper = this.start();
  }

  /** What a shell starts before this moment through a parent that ends at once would not be found. */
  ready(): Promise<void> {
    this.helper ??= this.start();
    return this.started;
  }

  /** `pid` is a shell this process has just started. */
  add(tab: string, pid: number): void {
    this.tabs.add(tab);
    this.lost.delete(tab);
    this.helper ??= this.start();
    this.helper.stdin.write(`add ${tab} ${pid} ${process.pid}\n`);
  }

  /** Ends everything started from the tab, also after its shell has exited. */
  async stop(tab: string): Promise<void> {
    this.lost.delete(tab);
    if (this.tabs.delete(tab)) await this.ask("stop", tab);
  }

  /** The helper lets go of what still runs, so it also survives the helper. */
  release(tab: string): void {
    this.lost.delete(tab);
    if (this.tabs.delete(tab)) this.helper?.stdin.write(`release ${tab}\n`);
  }

  /** Whether the helper has failed and taken the programs of the tab with it: then nobody has ended them. */
  wasLost(tab: string): boolean {
    return this.lost.has(tab);
  }

  /** Those of the processes that belong to the tab, as `pid:start` with the time of their start. */
  async inside(tab: string, pids: number[]): Promise<string[]> {
    if (this.lost.has(tab)) throw new Error("The helper with the processes of the tab has failed.");
    if (!this.tabs.has(tab) || pids.length === 0) return [];
    const answer = await this.ask("inside", tab, ...pids.map(String));
    if (!answer) throw new Error("The helper with the processes of the tabs does not answer.");
    return answer;
  }

  /** Every question has a number, and the answer starts with it. Returns the rest, or null if no answer comes. */
  private ask(command: string, ...words: string[]): Promise<string[] | null> {
    const { helper } = this;
    if (!helper) return Promise.resolve(null);
    this.questions++;
    const number = this.questions;
    return new Promise((resolve) => {
      const finish = (rest: string[] | null = null) => {
        clearTimeout(timer);
        this.waiting.delete(number);
        resolve(rest);
      };
      const timer = setTimeout(finish, ANSWER_TIMEOUT);
      this.waiting.set(number, finish);
      helper.stdin.write(`${[command, number, ...words].join(" ")}\n`);
    });
  }

  dispose(): void {
    this.helper?.stdin.end();
  }

  private start(): ChildProcessWithoutNullStreams {
    const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", loadScript(this.script)];
    const helper = spawn("powershell.exe", args, { env: cleanEnv(), windowsHide: true });
    createInterface({ input: helper.stdout }).on("line", (line) => {
      const [number, ...rest] = line.split(" ");
      this.waiting.get(Number(number))?.(rest);
    });
    this.started = new Promise((resolve) => {
      const timer = setTimeout(resolve, START_TIMEOUT);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      // The first output is the word "ready".
      helper.stdout.once("data", done);
      helper.once("exit", done);
      helper.once("error", done);
    });
    helper.stderr.on("data", (text) => console.error(`Jobs: ${text}`));
    // Windows ends the programs of all tabs together with the helper, so there is nothing left to stop.
    const lost = () => {
      if (this.helper !== helper) return;
      this.helper = undefined;
      for (const tab of this.tabs) this.lost.add(tab);
      this.tabs.clear();
      for (const done of this.waiting.values()) done();
    };
    helper.on("error", lost);
    helper.on("exit", lost);
    // The helper may be gone before the last line is written; `lost` handles that.
    helper.stdin.on("error", (error) => console.error(`Jobs: ${error.message}`));
    return helper;
  }
}
