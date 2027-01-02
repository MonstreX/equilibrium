import type { ChildProcess } from "node:child_process";
import type { EnvId, ShellInfo } from "@shared/types";

/** Every process started from a tab carries this variable, also in WSL. */
export const TAB_VARIABLE = "ADE_TAB";

export interface ProgramStart {
  command: string;
  args: string[];
  /** The arguments are quoted already. */
  isQuoted?: boolean;
}

export interface Launch {
  file: string;
  /** A string is passed as it is, for programs with their own rules of quoting. */
  args: string[] | string;
  /** Folder of the host the process starts in. */
  cwd: string;
}

/**
 * The processes that were started from the tabs, also those whose parents have ended. None of them may go on without the
 * core: they end with `dispose`, and also if the core itself fails.
 */
export interface TabProcesses {
  /** What a shell starts before this moment through a parent that ends at once may not be found. */
  ready(): Promise<void>;
  /** `pid` is a shell this process has just started, with `TAB_VARIABLE` among its variables. */
  add(tab: string, pid: number): void;
  /** Ends everything started from the tab, also after its shell has exited. */
  stop(tab: string): Promise<void>;
  /** Nobody will stop the tab any more: what it has left goes on by itself. */
  release(tab: string): void;
  /** Whether the programs of the tab have ended by a failure of the app itself: then nobody has ended them. */
  wasLost(tab: string): boolean;
  /**
   * Those of the processes that belong to the tab, as `pid:start` with the time of their start in the words of the
   * system. Fails if nobody can tell.
   */
  inside(tab: string, pids: number[]): Promise<string[]>;
  /** Ends everything started from all tabs. */
  dispose(): void;
}

export interface RunningProgram {
  pid: number;
  /** The name of its file. */
  file: string;
  /** What it calls itself, or empty. */
  title: string;
  /** With its arguments. */
  line: string;
}

/** Who has locked a file. */
export interface Holder {
  /** That program, and those that have started it, the nearest first; never empty. */
  programs: RunningProgram[];
  /** It was started by the app, mostly from a tab. */
  isOwn: boolean;
}

/**
 * The computer the app runs on (ADR-0010). Everything that is done in another way in Windows and in Linux stands here;
 * `tests/env/host.test.ts` says what every host has to keep to.
 */
export interface Host {
  env: EnvId;
  /**
   * The variables a terminal of the user has and a program from the menu of the desktop may lack, above all PATH. Empty
   * if the shell does not tell them. Not there where all programs have the same variables.
   */
  loginVariables?(): Promise<Record<string, string>>;
  /** The folder of the user. */
  home(): string;
  /** `scripts` is the folder with the scripts of the app for the shells. */
  tabProcesses(scripts: string): TabProcesses;
  /** The program of a process with its arguments, `null` if there is no such process. Fails if nobody can tell. */
  commandLine(pid: number): Promise<string | null>;
  /** The program that has locked a file; nothing if there is none. Fails if nobody can tell, or not in time. */
  heldBy(file: string, timeout: number): Promise<Holder | undefined>;
  /** Ends a process this one has started, with everything below it. */
  endTree(child: ChildProcess): void;
  /** Where a server listens that only programs of this computer can reach. Only one can listen there at a time. */
  channel(name: string): string;
  /**
   * A program on PATH, and not a script that starts it: if only the script were ended, the program would go on.
   * `packaged` are its places inside of the packages npm has installed for all projects.
   */
  findProgram(name: string, packaged?: string[]): string | undefined;
  /** How a command the user has written is started; the first of the `words` is the program. */
  startOf(words: string[]): ProgramStart | undefined;
  /** An editor that only shows a file, if there is one; opening it by its type could start it as a program. */
  editor(): string | undefined;
  /**
   * Makes `path` another name of the file `target`. If the system does not allow it, `copy` is returned: it will not
   * follow the changes of the file.
   */
  linkFile(target: string, path: string): Promise<"link" | "copy">;
  linkFolder(target: string, path: string): Promise<void>;
  /** The shells of the host itself, the usual one first. */
  shells(): Promise<ShellInfo[]>;
  /**
   * How one of them is started in the folder `cwd`. `forAgent`: an agent will run in it, so it has to know the profiles of the
   * tab, whatever shell this is.
   */
  launch(shell: string, cwd: string, scripts: string, forAgent?: boolean): Promise<Launch>;
}
