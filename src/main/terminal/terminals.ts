import { access } from "node:fs/promises";
import { NO_PROJECT, shellEnv } from "@shared/accounts";
import { isHost, isWindows } from "@shared/env";
import { isReport } from "@shared/reports";
import { t } from "@shared/texts";
import type { TabState, TerminalTab } from "@shared/types";
import { spawn } from "node-pty";
import type { TabProcesses } from "../env/host";
import { stopTab } from "../env/stop";
import type { Store } from "../store";
import { homeFor } from "./home";
import { agentRuns, leadingText, type ShownConversation, typedText } from "./output";
import { onEnd, onShellExit, releaseReader, shellStarted } from "./pty";
import { isAsking, newSession, type Session, type Size, type TerminalFolders, variablesOf } from "./session";
import type { ShellLine } from "./shell-line";
import { isOwnFolder, launchShell, startPlace } from "./shells";

export interface TerminalEvents {
  /**
   * Command to put into the shell of a new tab, for tabs of agents. Asked before the folder of the tab is read.
   * `asked` is set after `runFirstCommand`.
   */
  firstCommand(tab: TerminalTab, asked: boolean): Promise<string | undefined>;
  data(tabId: string, data: string, start: number): void;
  reset(tabId: string): void;
  exit(tabId: string, code: number): void;
  /** `acted`: an agent has worked there since the last rest. */
  state(tabId: string, state: TabState, acted: boolean): void;
  /** The shell has gone to another folder, which the tab knows by now. */
  moved(tabId: string): void;
  /** Codex has named its conversation; this comes before `agent`. */
  conversation(tabId: string, shown: ShownConversation): void;
  /** An agent in the shell has shown its state, or it has ended. */
  agent(tabId: string, runs: boolean): void;
  /** The shell has gone while an agent ran in it, and the user has not ended the agent. */
  interrupted(tabId: string): void;
}

/** Output the window has not shown yet: above the first number the program waits, below the second it goes on. */
const PAUSE_ABOVE = 1_000_000;
const RESUME_BELOW = 200_000;
/** Small pieces of output are sent together. */
const BATCH_MS = 8;
/** Text that follows a prompt of cmd sooner than this was not typed by the user. */
const ECHO_MS = 100;
/** While the title still names a batch file, a prompt counts as the end only after this time. */
const STEP_MS = 400;
/** On a busy computer the next step comes even later: until then the tab goes back to work. */
const LATE_STEP_MS = 5000;
/** After this time a shell that has not marked its prompt is taken for ready. */
const NO_MARKS_MS = 5000;
/** As many of these times pass before the same is thought of a shell that has asked something. */
const QUESTION_WAITS = 12;
/** The last output of a shell may come after its end. */
const LAST_OUTPUT_MS = 300;
/** Of a saved command that starts; its view tells the real one at once. */
const FIRST_SIZE: Size = { cols: 80, rows: 24 };
/** Characters typed ahead that are remembered. */
const AHEAD_LIMIT = 1000;

/** The other marks mean that the tab rests, see `MarkScanner`. */
const MARK_STATES: Record<string, TabState | undefined> = { C: "working", W: "working", Q: "attention" };

/** Shells of the terminal tabs. A shell starts when its tab is shown for the first time. */
export class Terminals {
  private readonly sessions = new Map<string, Session>();
  private readonly restarting = new Map<string, Promise<void>>();
  private readonly runAtStart = new Set<string>();
  /** The app is about to end, so nothing may start any more. */
  private closing = false;

  constructor(
    private readonly store: Store,
    private readonly folders: TerminalFolders,
    private readonly jobs: TabProcesses,
    private readonly events: TerminalEvents,
  ) {}

  /** The first command of this tab runs at its next start. Otherwise only agents start by themselves. */
  runFirstCommand(tabId: string): void {
    this.runAtStart.add(tabId);
  }

  states(): Record<string, TabState> {
    return Object.fromEntries([...this.sessions].map(([id, session]) => [id, session.state]));
  }

  /** Whether the last command has ended with an error, as far as the shell tells it. */
  hasFailed(tabId: string): boolean {
    return (this.sessions.get(tabId)?.marks.exitCode ?? 0) !== 0;
  }

  /** The agent of the tab waits for the user to start it, so whatever runs there is something else. */
  onlyOffers(tabId: string): boolean {
    return this.sessions.get(tabId)?.offered ?? false;
  }

  async attach(tabId: string, size: Size): Promise<{ data: string; end: number; running: boolean; replay: boolean }> {
    const replay = this.sessions.has(tabId);
    const tab = this.store.tab(tabId);
    // A saved command is not started before the user asks for it, see `runFirstCommand`.
    if (!replay && tab.kind === "terminal" && tab.commandId && !this.runAtStart.has(tabId)) {
      return { data: "", end: 0, running: false, replay };
    }
    const session = this.sessions.get(tabId) ?? this.open(tabId, size);
    session.attached = true;
    await session.started;
    this.flush(tabId, session);
    // A window that connects gets everything at once, so nothing it missed is waiting any more.
    session.unseen = 0;
    session.pty?.resume();
    this.resize(tabId, size);
    const running = session.pty !== undefined && !session.over;
    return { data: session.output.read(), end: session.output.end, running, replay };
  }

  ack(tabId: string, length: number): void {
    const session = this.sessions.get(tabId);
    if (!session) return;
    session.unseen = Math.max(0, session.unseen - length);
    if (session.unseen < RESUME_BELOW) session.pty?.resume();
  }

  /** Until a window connects again nothing waits for it: the output is kept, and the programs go on. */
  windowLost(): void {
    for (const session of this.sessions.values()) {
      session.attached = false;
      session.unseen = 0;
      session.pty?.resume();
    }
  }

  /** The line editor of the shell, for the input field of the app. */
  line(tabId: string): ShellLine {
    const session = this.sessions.get(tabId);
    if (!session || session.over) throw new Error(t().shell.terminalOver);
    return session.line;
  }

  write(tabId: string, data: string): void {
    const session = this.sessions.get(tabId);
    if (!session || session.over) return;
    const starts = !session.pty || (session.firstCommand && !isReport(data));
    if (starts && this.holdBack(session, data)) return;
    session.pty?.write(data);
    if (isReport(data)) return;
    const atPrompt = session.promptAt !== undefined;
    const entered = data.lastIndexOf("\r");
    if (entered < 0) {
      if (atPrompt) session.promptAt = 0;
      else session.ahead = (session.ahead + typedText(data)).slice(-AHEAD_LIMIT);
      return;
    }
    // cmd marks only its prompt, so an entered line counts as the start of a command until the next prompt.
    session.line.entered();
    session.ahead = typedText(data.slice(entered));
    session.promptAt = undefined;
    if (atPrompt) this.setState(tabId, session, "working");
  }

  /**
   * Keys typed before the first command wait for it. Only the answer to a question and Ctrl+C are for the start of the
   * shell itself; as in any terminal, Ctrl+C also takes back what was typed before it.
   */
  private holdBack(session: Session, data: string): boolean {
    // What was typed before the question is no part of the answer.
    const { pty, marked, output, batch, questions } = session;
    const answers = pty !== undefined && marked && questions.answer(output.read() + batch);
    const stops = data.includes("\u0003");
    if (answers) session.unanswered = 0;
    if (stops || !answers) session.early = stops ? "" : session.early + data;
    return !answers && !(stops && pty);
  }

  private writeEarly(tabId: string, session: Session): void {
    const { early } = session;
    session.early = "";
    if (early && this.sessions.get(tabId) === session) this.write(tabId, early);
  }

  resize(tabId: string, size: Size): void {
    const session = this.sessions.get(tabId);
    if (!session || (session.size.cols === size.cols && session.size.rows === size.rows)) return;
    session.size = size;
    if (session.ready) this.applySize(session);
  }

  /** A second call while the first one is running joins it. */
  restart(tabId: string): Promise<void> {
    const running = this.restarting.get(tabId);
    if (running) return running;
    const restart = this.replace(tabId).finally(() => this.restarting.delete(tabId));
    this.restarting.set(tabId, restart);
    return restart;
  }

  private async replace(tabId: string): Promise<void> {
    const old = this.sessions.get(tabId);
    if (!old && !this.runAtStart.has(tabId)) return;
    await this.close(tabId);
    const { size, attached } = old ?? { size: FIRST_SIZE, attached: true };
    // The user may have closed the tab meanwhile.
    if (!this.store.state.tabs.some((tab) => tab.id === tabId)) return;
    this.events.reset(tabId);
    const session = this.open(tabId, size);
    // The view of the tab stays and shows the new shell.
    session.attached = attached;
    await session.started;
  }

  /** Ends the shell with everything started from it; the output stays. */
  async stop(tabId: string): Promise<void> {
    const session = this.sessions.get(tabId);
    if (!session) return;
    await session.started;
    session.stopping = true;
    if (session.agentRuns) this.events.interrupted(tabId);
    // A paused terminal would never report its end.
    session.pty?.resume();
    // Programs started from the shell may still run after the shell itself has ended.
    await stopTab(this.jobs, tabId);
    if (!session.pty) return;
    await Promise.race([session.ended, new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (!session.pty) return;
    session.pty.kill();
    releaseReader(session.pty);
  }

  async close(tabId: string): Promise<void> {
    await this.stop(tabId);
    this.sessions.delete(tabId);
  }

  async stopAll(): Promise<void> {
    this.closing = true;
    await Promise.all([...this.sessions.keys()].map((id) => this.stop(id)));
  }

  private open(tabId: string, size: Size): Session {
    if (this.closing) throw new Error(t().common.appCloses);
    const tab = this.store.tab(tabId);
    if (tab.kind !== "terminal") throw new Error(t().common.notTerminal);
    if (tab.projectId !== NO_PROJECT && this.store.project(tab.projectId).inactive) {
      // What the user has asked for must not run by itself when the project comes back.
      this.runAtStart.delete(tabId);
      throw new Error(t().common.projectInactive);
    }
    const session = newSession(tab, size, this.folders);
    this.sessions.set(tabId, session);
    session.started = this.start(session, tab).catch((error: Error) => {
      this.receive(tabId, session, `\u001b[31m${error.message}\u001b[0m\r\n`);
      this.flush(tabId, session);
      this.setState(tabId, session, "error");
      this.events.exit(tabId, 1);
    });
    this.events.state(tabId, session.state, false);
    return session;
  }

  private async start(session: Session, tab: TerminalTab): Promise<void> {
    const { id: tabId, agent, login, commandId } = tab;
    // The variables of the user's own login shell are for them as well.
    const needsProfile = (agent ?? login ?? commandId) !== undefined;
    const asked = this.runAtStart.delete(tabId);
    const command = await this.events.firstCommand(tab, asked);
    const place = await startPlace(tab, await homeFor(this.store, tab));
    const launch = await launchShell(session.shell, place, this.folders.scripts, needsProfile);
    await access(launch.cwd).catch(() => {
      throw new Error(t().common.folderNotFound(launch.cwd));
    });
    // An agent only goes on with its conversation and waits; anything else needs a request of the user.
    // Without the setting it waits for Enter after a restart of the app; a new shell in an open tab is such a request.
    const mayGoOn = this.store.state.settings.resumeSessions || this.restarting.has(tabId);
    const runs = asked || (mayGoOn && (agent ?? tab.running) !== undefined);
    if (command) session.firstCommand = runs ? `${command}\r` : command;
    session.offered = command !== undefined && !runs;
    const env = shellEnv(session.shell);
    session.marked = isWindows(env) || needsProfile;
    if (isHost(env)) await this.jobs.ready();
    const pty = spawn(launch.file, launch.args, {
      ...session.size,
      cwd: launch.cwd,
      env: variablesOf(tab, this.folders),
      // The console host of Windows itself stays in memory after its shell has ended.
      useConptyDll: true,
    });
    this.jobs.add(tabId, await shellStarted(pty));
    session.pty = pty;
    pty.onData((data) => {
      if (!session.ready) {
        session.ready = true;
        this.applySize(session);
        this.waitForPrompt(tabId, session);
      }
      this.receive(tabId, session, data);
    });
    // Otherwise it follows the command.
    if (!session.firstCommand) this.writeEarly(tabId, session);
    onShellExit(pty, (code) => setTimeout(() => this.finish(tabId, session, code), LAST_OUTPUT_MS));
    session.ended = new Promise((resolve) => {
      onEnd(pty, (code) => {
        this.finish(tabId, session, code);
        session.pty = undefined;
        releaseReader(pty);
        resolve();
      });
    });
  }

  /** The shell has ended. */
  private finish(tabId: string, session: Session, code: number): void {
    // The tab may have a new shell by now.
    if (session.over || this.sessions.get(tabId) !== session) return;
    this.flush(tabId, session);
    session.over = true;
    this.setState(tabId, session, code === 0 || session.stopping ? "exited" : "error");
    this.events.exit(tabId, code);
    if (!session.agentRuns || session.stopping) return;
    if (code === 0) setTimeout(() => this.agentEnded(tabId, session), LAST_OUTPUT_MS);
    else this.events.interrupted(tabId);
  }

  /**
   * The user has ended the agent, and the shell had nothing more to do. If the helper with the processes fails, Windows
   * ends its shells with the same code, and the news about the helper may come a moment after theirs.
   */
  private agentEnded(tabId: string, session: Session): void {
    if (this.sessions.get(tabId) !== session) return;
    if (this.jobs.wasLost(tabId)) this.events.interrupted(tabId);
    else this.events.agent(tabId, false);
  }

  private applySize({ pty, size }: Session): void {
    if (!pty || (pty.cols === size.cols && pty.rows === size.rows)) return;
    try {
      pty.resize(size.cols, size.rows);
    } catch {
      // The shell has just ended and the pseudoconsole is gone; `onExit` follows.
    }
  }

  /** A shell without the marks never says that it is ready. */
  private waitForPrompt(tabId: string, session: Session): void {
    setTimeout(() => {
      const asks = session.firstCommand && !session.stopping && !session.over && isAsking(session);
      if (asks && ++session.unanswered < QUESTION_WAITS) this.waitForPrompt(tabId, session);
      else this.typeFirstCommand(tabId, session);
    }, NO_MARKS_MS);
  }

  private typeFirstCommand(tabId: string, session: Session): void {
    // The tab may have been closed or restarted while the shell was still starting.
    if (!session.firstCommand || session.stopping || session.over || this.sessions.get(tabId) !== session) return;
    const entered = session.firstCommand.includes("\r");
    if (!entered && session.early) {
      // The user has already typed something else, and the two must not become one command.
      session.firstCommand = undefined;
      this.writeEarly(tabId, session);
      return;
    }
    session.pty?.write(session.firstCommand);
    // An agent that fails at once shows no title; the next prompt says that it has ended.
    session.agentRuns = entered && !session.saved;
    if (entered) session.line.entered();
    // cmd does not mark the start of a command, see `write`.
    if (entered && session.shell === "cmd") {
      session.promptAt = undefined;
      this.setState(tabId, session, "working");
    }
    // Not every shell has prompts to tell that, so from now on somebody has to look after the agent.
    if (session.agentRuns) this.events.agent(tabId, true);
    // A command that is only offered is not a command at work.
    session.ahead = entered ? "" : session.firstCommand;
    session.firstCommand = undefined;
    this.writeEarly(tabId, session);
  }

  private receive(tabId: string, session: Session, data: string): void {
    session.batch += data;
    session.timer ??= setTimeout(() => this.flush(tabId, session), BATCH_MS);
  }

  private flush(tabId: string, session: Session): void {
    clearTimeout(session.timer);
    session.timer = undefined;
    const data = session.batch;
    if (!data) return;
    session.batch = "";
    const start = session.output.append(data);
    if (session.attached) session.unseen += data.length;
    if (session.unseen > PAUSE_ABOVE) session.pty?.pause();
    this.events.data(tabId, data, start);
    const { conversation } = session.marks;
    const marks = session.marks.scan(data);
    session.titles.scan(data);
    session.line.follow(marks, session.marks.takesLines);
    if (!session.pty || session.over) return;
    const shown = session.marks.conversation;
    if (shown && shown !== conversation) this.events.conversation(tabId, shown);
    this.remember(tabId, session, marks);
    session.acted ||= marks.some((one) => "WQ".includes(one));
    this.showState(tabId, session, marks);
    // At the end: the prompt is over as soon as the command is entered.
    if (marks.includes("B")) this.typeFirstCommand(tabId, session);
  }

  private showState(tabId: string, session: Session, marks: string[]): void {
    const mark = marks.at(-1);
    // What begins and ends within one batch has worked as well: the end of a login or of an answer matters to others.
    if (marks.some((one) => MARK_STATES[one] === "working")) this.setState(tabId, session, "working");
    if (session.shell === "cmd" && this.echoes(session, mark)) this.setState(tabId, session, "working");
    else if (mark && MARK_STATES[mark]) this.setState(tabId, session, MARK_STATES[mark]);
    else if (mark && session.titles.running) this.restLater(tabId, session);
    else if (mark) this.setState(tabId, session, "idle");
  }

  /** What the tab needs to come back after a restart of the app. */
  private remember(tabId: string, session: Session, marks: string[]): void {
    const before = session.agentRuns;
    session.agentRuns = agentRuns(marks, before);
    if (session.agentRuns) session.offered = false;
    // The end of an agent that is ended with its tab is not a decision about the agent.
    if (session.stopping) return;
    // An agent at work changes its title all the time.
    const signs = marks.includes("R") || (session.state !== "working" && marks.some((mark) => "WQ".includes(mark)));
    if (session.agentRuns ? signs : before) this.events.agent(tabId, session.agentRuns);
    const { folder } = session.marks;
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (!folder || tab?.kind !== "terminal" || tab.cwd === folder || !isOwnFolder(session.shell, folder)) return;
    this.store.update(() => {
      tab.cwd = folder;
    });
    this.events.moved(tabId);
  }

  /** The echo of the next step of a batch file may come a moment after its prompt. */
  private restLater(tabId: string, session: Session): void {
    clearTimeout(session.resting);
    session.resting = setTimeout(() => {
      if (session.pty && !session.over) this.setState(tabId, session, "idle");
    }, STEP_MS);
  }

  /** A batch file prints the prompt before every command it runs, and the command itself right after it. */
  private echoes(session: Session, mark: string | undefined): boolean {
    if (mark === "B") session.promptAt = Date.now();
    const limit = session.titles.running ? LATE_STEP_MS : ECHO_MS;
    const atOnce = session.promptAt !== undefined && Date.now() - session.promptAt < limit;
    // A program in the background may print right after the prompt as well, but then the command has ended.
    if (session.titles.finished) return false;
    const text = leadingText(session.marks.after);
    // What was typed before the prompt came is shown right after it as well.
    if (!atOnce || !text || session.ahead.includes(text)) return false;
    session.promptAt = undefined;
    return true;
  }

  private setState(tabId: string, session: Session, state: TabState): void {
    clearTimeout(session.resting);
    const { acted } = session;
    if (state !== "working" && state !== "attention") session.acted = false;
    if (session.state === state) return;
    session.state = state;
    // An agent that ends together with its shell was cut off: by the user, by the app or by a failure of `jobs`.
    this.events.state(tabId, state, acted && state !== "exited");
  }
}
