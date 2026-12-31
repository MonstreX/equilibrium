import type { ThemeColors } from "@shared/types";
import type { IMarker, Terminal } from "@xterm/xterm";
import { bridge, send, showError } from "../state";
import { isBlank, type Run, readRuns } from "./cells";
import { typeInto } from "./text";

/** The input field of a terminal. */
export interface FieldState {
  /** `sent`: a command has just been entered; the field goes only if the command takes a moment. */
  phase: "closed" | "open" | "sent";
  /** The prompt of the shell; the text comes after its last line. */
  prompt: Run[][];
  /** Another number means a new, empty field. */
  id: number;
}

export const CLOSED: FieldState = { phase: "closed", prompt: [], id: 0 };

/** A shorter command would only make the field flicker. */
const SENT_MS = 150;
/** So soon after a terminal is read anew the keys go on with what stood in its field. */
const SAME_LINE_MS = 1000;
/** Shells show it before a line that belongs to the one above. */
const GOES_ON: Run[][] = [[{ text: ">> ", style: { opacity: 0.6 } }]];

export interface PromptListener {
  field(state: FieldState): void;
  /** Text for the field: what the user has typed before it was there. */
  insert(text: string): void;
  /** The same for a field that has got newer text already. */
  prepend(text: string): void;
  /** What is in the field now. */
  text(): string;
  /** The keys belong to the terminal from now on. */
  leave(): void;
}

/** Follows the prompts of a shell (OSC 133) and tells when the input field takes the place of its line editor. */
export class Prompt {
  /** The first row of the prompt that is not empty; not set for a command that goes on: that is where the cursor is. */
  top: IMarker | undefined;
  private start: IMarker | undefined;
  /** The prompt as it was read last. */
  private read: Run[][] = [];
  private state = CLOSED;
  /** The shell has told that it takes commands from the field; the next command may be another shell. */
  private takes = false;
  private fresh = false;
  /** Bash draws the prompt again after every key of the app, which says nothing new. */
  private again = false;
  /** The shell waits for a command. */
  private waits = false;
  /** Something may be in the line of the shell itself: typed ahead, or put there by the app. */
  private typed = true;
  private turn = 0;
  private closing: number | undefined;
  private replaying = true;
  /** Keys that are typed while the text is on its way between the shell and the field; otherwise `null`. */
  private held: string[] | null = null;
  /** What has been taken from the line of the shell and is not in the field yet. */
  private taken = "";
  /** What stood in the field when the output was read anew. */
  private kept = "";
  private keptAt = 0;
  /** The number of the command that is on its way to the shell, or 0. */
  private submitting = 0;
  private submitted = 0;
  private fields = 0;

  constructor(
    private readonly terminal: Terminal,
    private readonly tabId: string,
    private colors: ThemeColors,
    private enabled: boolean,
    private readonly listener: PromptListener,
  ) {}

  get isOpen(): boolean {
    return this.state.phase === "open";
  }

  get phase(): FieldState["phase"] {
    return this.state.phase;
  }

  dispose(): void {
    this.turn++;
    window.clearTimeout(this.closing);
  }

  restyle(colors: ThemeColors, enabled: boolean): void {
    const changed = this.enabled !== enabled;
    this.enabled = enabled;
    this.colors = colors;
    if (!changed) return;
    if (enabled) {
      this.typed = true;
      this.settle();
      return;
    }
    const text = this.isOpen ? this.listener.text() : "";
    this.close();
    // The line of the shell takes its place and what was in it.
    if (text) bridge.invoke("termSubmit", this.tabId, text, false).catch(showError);
  }

  /** The output from before is about to come once more, perhaps that of a new shell. */
  replays(): void {
    if (this.isOpen) this.kept = this.listener.text();
    this.keptAt = Date.now();
    this.reset();
    this.replaying = true;
  }

  /** The output from before is on the screen, and only its last prompt counts. */
  replayed(): void {
    this.replaying = false;
    this.settle();
  }

  /** A new shell. */
  reset(): void {
    this.fresh = false;
    this.again = false;
    this.waits = false;
    this.takes = false;
    this.typed = true;
    this.held = null;
    this.taken = "";
    this.submitting = 0;
    this.close();
  }

  /** Keeps keys back that would get to the shell or to the field out of their order. */
  hold(keys: string): boolean {
    this.held?.push(keys);
    return this.held !== null;
  }

  /** The new field is on the page. Returns the text that belongs into it; `before` is what has come for it meanwhile. */
  shown(before = ""): string {
    const keys = this.held ?? [];
    this.held = null;
    const { text, entered, rest } = typeInto(before + this.kept + this.taken, keys);
    this.kept = "";
    this.taken = "";
    if (!entered) return text;
    this.held = rest;
    this.submit(text);
    return "";
  }

  /** Text has gone to the program or to the shell past the field. */
  wasTyped(): void {
    this.typed = true;
  }

  /** Keys are about to go that way. Returns what belongs before them. */
  passes(): string {
    this.wasTyped();
    // Several lines would run, and what is typed later may be meant for a program that asks something.
    if (this.kept.includes("\n") || Date.now() - this.keptAt > SAME_LINE_MS) return "";
    const { kept } = this;
    this.kept = "";
    return kept;
  }

  /** Returns whether the mark says something new about the shell. */
  mark(letter: string, args: string[] = []): boolean {
    const own = args.at(-1) === "input";
    if (letter === "D" && own) this.takes = true;
    // The others are those of the user, and bash draws them again after every request, see `MarkScanner`.
    if (this.takes && !own && "DABCP".includes(letter)) return false;
    const again = this.again;
    if (letter !== "K") this.again = letter === "E";
    if (again && letter === "P") return false;
    if (letter === "D") this.fresh = true;
    else if (letter === "A") {
      this.start?.dispose();
      this.start = this.terminal.registerMarker(0);
    } else if (letter === "C") {
      this.waits = false;
      this.takes = false;
      if (this.state.phase !== "sent") this.close();
    } else if (letter === "P") {
      this.waits = true;
      this.top?.dispose();
      this.top = undefined;
      this.settle(GOES_ON);
    } else if (letter === "B") this.prompted();
    return true;
  }

  /** The line editors draw their prompts again and again; only after the end of a command it is a new one. */
  private prompted(): void {
    const fresh = this.fresh;
    this.fresh = false;
    this.waits ||= fresh;
    this.read = this.readScreen();
    if (fresh) this.settle(this.read);
    else if (this.isOpen) this.show("open", this.read);
  }

  submit(text: string): void {
    if (!this.isOpen) return;
    this.waits = false;
    const own = ++this.submitted;
    this.submitting = own;
    this.held ??= [];
    this.listener.leave();
    this.show("sent", this.state.prompt);
    this.closing = window.setTimeout(() => this.close(), SENT_MS);
    bridge
      .invoke("termSubmit", this.tabId, text, true)
      .catch((error) => {
        this.listener.insert(text);
        showError(error);
      })
      .finally(() => {
        // After the command, as typed ahead; a new shell knows nothing of them.
        if (this.submitting === own) this.release();
      });
  }

  /** The kept keys go to the program or to the shell. */
  private release(): void {
    this.submitting = 0;
    const keys = this.held;
    this.held = null;
    if (keys?.length) send("termWrite", this.tabId, this.passes() + keys.join(""));
  }

  private settle(prompt?: Run[][]): void {
    if (this.replaying || !this.waits || !this.takes || !this.enabled) return;
    this.read = prompt ?? this.readScreen();
    this.open().catch(showError);
  }

  /** What is typed in the shell's own line comes into the field first. */
  private async open(): Promise<void> {
    const turn = ++this.turn;
    // The shell is done with the last command, also if the answer about it comes later: the kept keys are for this field.
    this.submitting = 0;
    // The field of a short command is still there and becomes the new one.
    window.clearTimeout(this.closing);
    if (this.typed) {
      this.typed = false;
      this.held ??= [];
      const text = await this.take(turn);
      this.taken += text ?? "";
      if (turn !== this.turn) {
        this.handOver();
        return;
      }
      // The shell has gone on meanwhile, for example with the first command of the tab.
      if (text === null || !this.waits) {
        this.typed = true;
        this.close();
        return;
      }
    }
    if (this.isOpen) {
      const text = this.shown();
      if (text) this.listener.insert(text);
    } else {
      // Until the field is on the page there is no other place for the keys.
      this.held ??= [];
      this.fields++;
    }
    if (this.waits) this.show("open", this.read);
  }

  /** The next prompt has opened its field before the text was there. */
  private handOver(): void {
    if (!this.isOpen || this.held || !this.taken) return;
    this.listener.prepend(this.taken);
    this.taken = "";
  }

  private async take(turn: number): Promise<string | null> {
    try {
      return await bridge.invoke("termTake", this.tabId);
    } catch (error) {
      this.typed = true;
      // The shell may have ended meanwhile.
      if (turn !== this.turn) return null;
      this.close();
      throw error;
    }
  }

  private close(): void {
    this.turn++;
    window.clearTimeout(this.closing);
    if (!this.submitting) this.release();
    if (this.state.phase === "closed") return;
    if (this.isOpen) this.listener.leave();
    this.state = CLOSED;
    this.listener.field(CLOSED);
  }

  private show(phase: "open" | "sent", prompt: Run[][]): void {
    this.state = { phase, prompt, id: this.fields };
    this.listener.field(this.state);
  }

  /** The prompt between its marks as it is on the screen now. */
  private readScreen(): Run[][] {
    const buffer = this.terminal.buffer.active;
    const last = buffer.baseY + buffer.cursorY;
    const first = this.start && !this.start.isDisposed ? Math.min(this.start.line, last) : last;
    const lines: Run[][] = [];
    for (let y = first; y <= last; y++) {
      const line = buffer.getLine(y);
      const runs = line ? readRuns(line, y === last ? buffer.cursorX : line.length, this.colors) : [];
      if (y < last && isBlank(runs.slice(-1))) runs.pop();
      if (lines.length > 0 || y === last || runs.length > 0) lines.push(runs);
    }
    this.top?.dispose();
    this.top = this.terminal.registerMarker(1 - lines.length);
    return lines;
  }
}
