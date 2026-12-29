import { join } from "node:path";
import { shellEnv } from "@shared/accounts";
import { distroOf } from "@shared/env";
import { APP_NAME } from "@shared/name";
import type { TabState, TerminalTab } from "@shared/types";
import type { IPty } from "node-pty";
import { cleanEnv } from "../env/exec";
import { TAB_VARIABLE } from "../env/host";
import { MarkScanner, Output, QuestionScanner, TitleScanner } from "./output";
import { ShellLine } from "./shell-line";

export interface Size {
  cols: number;
  rows: number;
}

export interface TerminalFolders {
  /** The scripts from `resources/shell`. */
  scripts: string;
  /** Files with the profile folders of the agents, see `ade.bash`. */
  run: string;
}

/** The user's prompt between the marks A and B, see `ade.ps1`; cmd itself can mark nothing else. */
const CMD_PROMPT = `$e]133;D$e\\$e]9;9;$P$e\\$e]133;A$e\\${process.env.PROMPT ?? "$P$G"}$e]133;B$e\\`;

export interface Session {
  shell: string;
  size: Size;
  output: Output;
  marks: MarkScanner;
  titles: TitleScanner;
  state: TabState;
  started: Promise<void>;
  pty?: IPty;
  /** The shell has printed something; before that node-pty postpones calls and may fail out of our reach. */
  ready?: boolean;
  /** The shell has ended; programs started from it may still print. */
  over?: boolean;
  /** Resolves when the shell and everything in its console have ended. */
  ended?: Promise<void>;
  stopping?: boolean;
  /** When cmd printed its last prompt, 0 once the user types there; undefined after a line has been entered. */
  promptAt?: number;
  /** Waits for the first prompt. */
  firstCommand?: string;
  /** The first command is a saved one of the project and no agent. */
  saved: boolean;
  /** The scripts of the app mark the prompts of this shell; another login shell of WSL has none. */
  marked: boolean;
  /** How long the user has not answered a question of the shell, in `NO_MARKS_MS`. */
  unanswered: number;
  questions: QuestionScanner;
  /** For the input field of the app. */
  line: ShellLine;
  /** Typed before the shell was there and before its first command. */
  early: string;
  /** Typed while a command runs: a program takes it, or cmd shows it after its next prompt. */
  ahead: string;
  batch: string;
  timer?: NodeJS.Timeout;
  /** Waits a moment before a prompt of cmd counts as the end of the command. */
  resting?: NodeJS.Timeout;
  unseen: number;
  /** A window shows the output and tells how much of it. */
  attached: boolean;
  agentRuns: boolean;
  /** An agent has worked or asked since the tab rested last; its title says so. */
  acted: boolean;
  /** The command of its agent was only typed in for the user, and no agent has shown itself since then. */
  offered: boolean;
}

/** The profile of a shell may ask something before the first prompt, and one key may be the whole answer. */
export const isAsking = ({ marked, output, batch, questions }: Session) =>
  marked && questions.isOpen(output.read() + batch);

export function newSession(tab: TerminalTab, size: Size, folders: TerminalFolders): Session {
  const session: Session = {
    shell: tab.shell,
    size,
    output: new Output(),
    marks: new MarkScanner(),
    titles: new TitleScanner(),
    state: "idle",
    started: Promise.resolve(),
    marked: true,
    saved: tab.commandId !== undefined,
    unanswered: 0,
    questions: new QuestionScanner(),
    line: new ShellLine(tab.shell, runFolder(tab, folders), (keys) => session.pty?.write(keys)),
    early: "",
    ahead: "",
    batch: "",
    unseen: 0,
    attached: false,
    agentRuns: false,
    acted: false,
    offered: false,
  };
  return session;
}

/** Profile folders are native to an environment, so each environment has its own files. */
function runFolder({ id, shell }: TerminalTab, folders: TerminalFolders): string {
  const env = shellEnv(shell);
  return join(folders.run, id, distroOf(env) ?? env);
}

export function variablesOf(tab: TerminalTab, folders: TerminalFolders): Record<string, string> {
  const shared = [process.env.WSLENV, TAB_VARIABLE, "ADE_RUN_DIR/p", "TERM_PROGRAM", "COLORTERM"];
  return cleanEnv({
    [TAB_VARIABLE]: tab.id,
    ADE_RUN_DIR: runFolder(tab, folders),
    TERM: "xterm-256color",
    TERM_PROGRAM: APP_NAME,
    COLORTERM: "truecolor",
    WSLENV: shared.filter(Boolean).join(":"),
    ...(tab.shell === "cmd" ? { PROMPT: CMD_PROMPT, PATH: `${join(folders.scripts, "cmd")};${process.env.PATH}` } : {}),
  });
}
