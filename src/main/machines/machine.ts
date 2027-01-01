import { Duplex } from "node:stream";
import {
  type Machine as About,
  type MachineProgress,
  type MachineStage,
  type NoPages,
  readAddress,
  targetOf,
} from "@shared/machines";
import { t } from "@shared/texts";
import type { AppState } from "@shared/types";
import type { Vars } from "../env/exec";
import type { Connection, Way } from "../env/ssh";
import type { Reply } from "../ipc/dispatch";
import { Calls, given, LOST } from "../link/calls";
import { Wire } from "../link/wire";
import { type Boot, boot, bootLine, type Files } from "./boot";
import type { Questions } from "./questions";
import { NOT_RUN, whyNoSetup, whyNot } from "./reasons";
import { BEAT_MS, type FromMachine, fromMachine, LONGEST, type Ready, SILENCE_MS } from "./talk";

const TIMES = {
  /** Before each new attempt; the last one holds for all that follow. */
  again: [1000, 2000, 5000, 10_000, 30_000],
  /** A connection that has held for so long was a good one: after a cut the app does not wait long for the next one. */
  good: 5000,
  /** A core that has gone on for so long does not end again and again. */
  held: 60_000,
  /** For the first words of a machine when nobody has to type a password. */
  first: 60_000,
  beat: BEAT_MS,
  silence: SILENCE_MS,
  /** For any word after this computer has slept. */
  awake: 4000,
};
/** The core has ended so often soon after its start that another start would not help. */
const MOST_ENDS = 5;
/** Of what `ssh` has said last; the reason of a failure is at the end. */
const KEPT_ERRORS = 4000;
const LEAVE_MS = 2000;
/** The code of `ssh` for its own failures; any other one comes from the machine. */
const SSH_FAILED = 255;
/** The words of `ssh` itself. The files of a login shell may say "Permission denied" about anything. */
const REFUSED = /Permission denied \(|Host key verification failed|Too many authentication failures/;
/** The port for the browser, see `freePort`. */
const PORT_TAKEN = /cannot listen to port|Could not request local forwarding/;
/** A page has asked for something, and nothing has answered. That says nothing about the connection itself. */
const NO_ANSWER = /^channel \d+: open failed: .*\r?\n/gm;
const FORBIDDEN = /open failed: administratively prohibited/;
const BUSY = new Set<MachineStage>(["connecting", "installing", "online", "busy"]);

/** Percents, or megabytes if nobody knows how many there will be. */
const shownOf = ({ done = 0, all }: MachineProgress): number => Math.floor(all ? (done * 100) / all : done / 1_000_000);

export interface MachineEvents {
  changed(stage: MachineStage, problem?: string): void;
  /** It has come further on its way to being connected, see `progress`. */
  progressed?(): void;
  /** Why the app does not want to work with this core, if so. */
  refuses?(state: AppState): string | undefined;
  /** The core there is ready. `kept`: it has gone on since the last connection. */
  ready(state: AppState, kept: boolean): unknown;
  receive(event: string, payload: unknown): unknown;
  hangs(problem: "silent" | "ending"): Promise<"wait" | "end">;
}

export interface Tools {
  /** Without `ask` nobody is asked for anything. */
  connect(way: Way, line: string, ask?: Vars): Connection;
  freePort(): Promise<number | undefined>;
  /** Why `ssh` cannot use this key file, if it cannot. */
  keyProblem(file: string): Promise<string | undefined>;
  questions: Pick<Questions, "allow">;
  files: Files;
  boot(): Boot;
}

/** One connection from its start to its end. */
interface Session {
  connection: Connection;
  errors: string;
  /** Where the browser gets to the server. */
  socks?: number;
  noPages?: NoPages;
  /** The machine has said its first line, so the login has worked. */
  hasSpoken?: boolean;
  isInstalling?: boolean;
  /** Its core hangs, and the machine waits for the decision of the user. */
  isUndecided?: boolean;
  /** The core there has ended. */
  isLost?: boolean;
  onlineSince?: number;
  wire?: Wire;
  calls?: Calls;
  /** The user has ended it, or it is known why nobody should try again. */
  final?: { stage: MachineStage; problem?: string };
}

/** A server as the window sees it: installs the core there, joins it and joins it again after a failure. See ADR-0015. */
export class Machine {
  stage: MachineStage = "off";
  problem: string | undefined;
  progress: MachineProgress | undefined;
  private session: Session | undefined;
  private failures = 0;
  /** How often in a row the core has ended soon after its start. */
  private ends = 0;
  /** A core was there and has not ended as far as this window knows. It may be from before the start of the app. */
  mayRun = false;
  private isAsking = false;
  /** The present attempt is one of the app itself. */
  private isOwnWish = false;
  /** It is needed again before the connection that was given up has ended. */
  private comesBack = false;
  /** When the user has answered last. */
  private answered = 0;
  /** The user has typed a password or a phrase since they have asked for the connection. */
  private hasTold = false;
  /** Tells an attempt that the user has given up from the one that counts. */
  private attempt = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly watchers: (() => void)[] = [];

  constructor(
    public about: About,
    private readonly tools: Tools,
    private readonly events: MachineEvents,
    private readonly times = TIMES,
  ) {}

  /** The port of this computer through which pages are loaded from the server, for as long as it is connected. */
  get socks(): number | undefined {
    return this.stage === "online" ? this.session?.socks : undefined;
  }

  get noPages(): NoPages | undefined {
    return this.stage === "online" ? this.session?.noPages : undefined;
  }

  /** The user asks for it, so `ssh` may ask the user. */
  connect(): void {
    if (BUSY.has(this.stage)) return;
    clearTimeout(this.timer);
    this.failures = 0;
    this.ends = 0;
    this.hasTold = false;
    this.begin(true);
  }

  /** The app asks for it by itself, so nobody is asked for anything, and it tries for as long as it takes. */
  rejoin(): void {
    this.comesBack = this.session?.final?.stage === "off";
    if (this.stage !== "off") return;
    this.mayRun = true;
    this.failures = 1;
    this.begin(false);
  }

  /** Nobody needs the server now, so the app tries no more by itself. What the user has asked for goes on. */
  rest(): void {
    const isTrying = this.isOwnWish && (this.stage === "connecting" || this.stage === "installing");
    if (this.stage === "waiting" || isTrying) this.disconnect();
  }

  /** The core on the machine goes on. */
  disconnect(): void {
    clearTimeout(this.timer);
    this.comesBack = false;
    this.attempt++;
    const { session } = this;
    if (!session) {
      this.turn("off");
      return;
    }
    session.final = { stage: "off" };
    this.leave(session);
  }

  /** The user does not want to wait for the work in a core of another version any more. */
  replace(): void {
    if (this.stage !== "busy") return;
    this.session?.wire?.send({ decision: "end" });
    this.isOwnWish = false;
    this.progress = { step: "start" };
    this.turn("connecting");
  }

  /** This computer has slept. Nobody has told the connection of it, and the next attempt may be far away. */
  wake(): void {
    if (this.stage === "waiting") {
      clearTimeout(this.timer);
      this.failures = 1;
      this.begin(false);
      return;
    }
    const { session } = this;
    if (!session?.calls) return;
    const asked = Date.now();
    void session.calls.send("page", "getTabStates", []);
    setTimeout(() => {
      if (this.session === session && (session.wire?.heard ?? 0) < asked) session.connection.kill();
    }, this.times.awake);
  }

  async call(method: string, args: unknown[]): Promise<Reply> {
    const reply = (await this.session?.calls?.send("page", method, given(args))) ?? LOST;
    return reply === LOST ? { ok: false, error: t().machines.notConnected(this.about.name) } : reply;
  }

  /** Something the core has to know that is no call of the page. */
  tell(method: string, args: unknown[]): void {
    void this.session?.calls?.send("core", method, given(args));
  }

  /**
   * Ends the core there with everything that runs in it. A machine that is only being connected is waited for: its core
   * may be at work already. One that has been left with a running core is connected once more. Fails if the core has not
   * ended in this time, which begins again with an answer of the user.
   */
  async quit(within: number): Promise<void> {
    if (this.mayRun && !BUSY.has(this.stage)) {
      clearTimeout(this.timer);
      this.begin(false);
    }
    if (!BUSY.has(this.stage)) return;
    this.isOwnWish = false;
    let late: NodeJS.Timeout | undefined;
    const limit = (time: number) => {
      late = setTimeout(() => {
        const left = this.isAsking ? within : this.answered + within - Date.now();
        if (left > 0) limit(left);
        else this.session?.connection.kill();
      }, time);
    };
    limit(within);
    while (this.stage !== "online" && BUSY.has(this.stage)) {
      // Whoever wants the end of everything there does not wait for the work in the core of another version.
      if (this.stage === "busy") this.replace();
      await new Promise<void>((resolve) => this.watchers.push(resolve));
    }
    const { session } = this;
    const reply = (await session?.calls?.send("core", "quit", [])) ?? LOST;
    clearTimeout(late);
    if (reply.ok) this.mayRun = false;
    if (reply.ok || session?.isLost) return;
    throw new Error(reply === LOST ? t().machines.notConnected(this.about.name) : reply.error);
  }

  private turn(stage: MachineStage, problem?: string): void {
    this.stage = stage;
    this.problem = problem;
    if (stage !== "connecting" && stage !== "installing") this.progress = undefined;
    this.events.changed(stage, problem);
    for (const watcher of this.watchers.splice(0)) watcher();
  }

  /** Told only when the user would see a difference: a download arrives in thousands of pieces. */
  private advance(progress: MachineProgress): void {
    const { progress: before } = this;
    this.progress = progress;
    if (before?.step !== progress.step || shownOf(before) !== shownOf(progress)) this.events.progressed?.();
  }

  private begin(mayAsk: boolean): void {
    this.attempt++;
    this.isOwnWish = !mayAsk;
    this.progress = { step: "login" };
    this.turn("connecting");
    this.run(mayAsk, this.attempt).catch((error: Error) => this.turn("failed", error.message));
  }

  private async run(mayAsk: boolean, attempt: number): Promise<void> {
    const target = targetOf(this.about);
    if (!target) return this.turn("failed", this.wrongAddress());
    const problem = target.keyFile === undefined ? undefined : await this.tools.keyProblem(target.keyFile);
    if (attempt !== this.attempt) return;
    if (problem) return this.turn("failed", problem);
    const socks = await this.tools.freePort();
    if (attempt !== this.attempt) return;
    const asked = mayAsk ? await this.tools.questions.allow(this.about.id, () => this.disconnect()) : undefined;
    if (attempt !== this.attempt) {
      asked?.stop();
      return;
    }
    const way = { ...target, login: this.about.login, socks };
    const connection = this.tools.connect(way, bootLine(this.tools.boot()), asked?.vars);
    const session: Session = { connection, errors: "", socks, ...(socks === undefined ? { noPages: "port" } : {}) };
    this.session = session;
    connection.stderr.setEncoding("utf8").on("data", (text) => this.hear(session, text));
    // The end of the connection tells everything that matters.
    connection.stdin.on("error", () => undefined);
    const ended = new Promise<number | null>((resolve) => {
      connection.once("error", (error) => {
        session.errors = error.message;
        resolve(SSH_FAILED);
      });
      connection.once("close", resolve);
    });
    const hanging = mayAsk ? undefined : setTimeout(() => connection.kill(), this.times.first);
    this.talk(session, () => clearTimeout(hanging)).catch((error: Error) => {
      session.final ??= { stage: "failed", problem: error.message };
      this.leave(session);
    });
    const code = await ended;
    clearTimeout(hanging);
    asked?.stop();
    this.hasTold ||= asked?.hasTold() ?? false;
    this.over(session, code);
  }

  private hear(session: Session, text: string): void {
    const said = session.errors + text;
    session.errors = said.replace(NO_ANSWER, "").slice(-KEPT_ERRORS);
    if (session.noPages !== undefined) return;
    if (PORT_TAKEN.test(said)) Object.assign(session, { noPages: "port", socks: undefined });
    else if (FORBIDDEN.test(said)) session.noPages = "forbidden";
    else return;
    if (this.stage === "online") this.events.changed(this.stage);
  }

  /** Returns when the relay speaks, or the connection is over. */
  private async talk(session: Session, spoken: () => void): Promise<void> {
    const { connection } = session;
    const isReady = await boot(connection, this.tools.files, {
      spoken: () => {
        spoken();
        session.hasSpoken = true;
        // What the files of the login shell have complained about is no reason for anything that follows.
        session.errors = "";
      },
      installing: () => {
        session.isInstalling = true;
        this.turn("installing");
      },
      at: (progress) => {
        if (this.session === session && !session.final) this.advance(progress);
      },
    });
    if (!isReady) return;
    const wire = new Wire(Duplex.from({ readable: connection.stdout, writable: connection.stdin }));
    wire.trust(LONGEST);
    session.wire = wire;
    const beat = setInterval(() => {
      // Before its first words the machine may still be unpacking; `ssh` itself watches the connection meanwhile.
      if (wire.heard !== undefined && Date.now() - wire.heard > this.times.silence) connection.kill();
      else wire.send({ beat: true });
    }, this.times.beat);
    connection.once("close", () => clearInterval(beat));
    wire.closed.then(() => this.leave(session));
    wire.listen((said) => {
      const parsed = fromMachine.safeParse(said);
      try {
        if (parsed.success) return this.take(session, parsed.data);
      } catch (error) {
        // Nothing a server says may end the app.
        console.error(error);
      }
      session.final = { stage: "failed", problem: t().machines.notUnderstood };
      this.leave(session);
    });
  }

  private take(session: Session, message: FromMachine): void {
    if ("reply" in message) session.calls?.answered(message.id, message.reply as Reply);
    // What a core tells before that belongs to one that is about to be replaced.
    const isHeard = session.calls !== undefined || ("event" in message && message.event === "problem");
    if ("event" in message && isHeard) this.events.receive(message.event, message.payload);
    if ("busy" in message) this.turn("busy");
    if ("ready" in message) this.join(session, message.ready as Ready);
    if ("hangs" in message) this.ask(session, message.hangs);
    if ("failed" in message) session.final = { stage: "failed", problem: message.failed };
    if ("over" in message) {
      this.mayRun = false;
      if (message.over === "taken") session.final = { stage: "taken" };
      else session.isLost = true;
    }
  }

  private join(session: Session, { state, kept }: Ready): void {
    const problem = this.events.refuses?.(state);
    if (problem) {
      this.mayRun = false;
      session.final = { stage: "failed", problem };
      this.leave(session);
      return;
    }
    if (session.wire) session.calls = new Calls(session.wire);
    session.onlineSince = Date.now();
    session.errors = "";
    this.mayRun = true;
    this.turn("online");
    this.events.ready(state, kept);
  }

  /** One question at a time, however often the machine asks. The answer goes to the connection there is by then. */
  private ask(session: Session, problem: "silent" | "ending"): void {
    session.isUndecided = true;
    if (this.isAsking) return;
    this.isAsking = true;
    void this.events.hangs(problem).then((decision) => {
      this.isAsking = false;
      this.answered = Date.now();
      const now = this.session;
      if (!now?.isUndecided) return;
      now.isUndecided = false;
      now.wire?.send({ decision });
    });
  }

  /** What has been said before still arrives; a connection that does not end is ended. */
  private leave({ connection, hasSpoken }: Session): void {
    connection.stdin.end();
    // `ssh` takes a question without an answer for an empty password, sends it and asks again.
    if (!hasSpoken) {
      connection.kill();
      return;
    }
    const timer = setTimeout(() => connection.kill(), LEAVE_MS);
    connection.once("close", () => clearTimeout(timer));
  }

  /** The settings take none, but the file with them may hold anything. */
  private wrongAddress(): string {
    const read = readAddress(this.about.address);
    const words = t().servers;
    return "option" in read ? words.otherOption(read.option) : words.wrong;
  }

  private over(session: Session, code: number | null): void {
    if (this.session !== session) return;
    this.session = undefined;
    const { onlineSince, errors } = session;
    const time = onlineSince === undefined ? 0 : Date.now() - onlineSince;
    if (time > this.times.good) this.failures = 0;
    if (time > this.times.held) this.ends = 0;
    if (session.isLost) this.ends++;
    const final = session.final ?? this.reasonToStop(session, code);
    if (final) {
      this.turn(final.stage, final.problem);
      if (this.comesBack) this.rejoin();
      return;
    }
    const { again } = this.times;
    const wait = again[Math.min(this.failures, again.length - 1)];
    this.failures++;
    // Whoever hears of it may want no other attempt.
    this.timer = setTimeout(() => this.begin(false), wait);
    this.turn("waiting", errors.trim() || t().machines.connectionLost);
  }

  /** Why another attempt would not help; the user has to change something first. */
  private reasonToStop(session: Session, code: number | null): Session["final"] {
    if (!session.calls) return this.whyNever(session, code);
    return this.ends >= MOST_ENDS ? { stage: "failed", problem: t().machines.coreFails } : undefined;
  }

  /** The same for a connection that has not come as far as the core. */
  private whyNever({ hasSpoken, isInstalling, errors }: Session, code: number | null): Session["final"] {
    const words = t().machines;
    const said = errors.trim();
    const { address } = this.about;
    const host = targetOf(this.about)?.host ?? address;
    const isFromMachine = code !== null && code !== SSH_FAILED;
    if (isFromMachine && !hasSpoken) {
      // Windows answers in a code page of its own.
      return { stage: "failed", problem: words.noLinux(said.includes("\uFFFD") ? "" : said) };
    }
    // What was set up before may also be on such a disk.
    if (isFromMachine && (isInstalling || code === NOT_RUN)) {
      return { stage: "failed", problem: words.notInstalled(whyNoSetup(said, code)) };
    }
    const isRefused = !hasSpoken && REFUSED.test(said);
    // Nobody has kept what the user has typed, unless an agent for keys has.
    if (isRefused && this.hasTold && this.failures > 0) return { stage: "failed", problem: words.askAgain };
    // With no failure before, it has never worked since the user has asked for it.
    if (!isRefused && this.failures > 0) return undefined;
    return { stage: "failed", problem: whyNot(said, host) || words.connectionLost };
  }
}
