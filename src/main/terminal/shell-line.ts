import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Completion } from "@shared/api";
import { t } from "@shared/texts";

/** Keys that no keyboard has; the scripts of the shells wait for them: one reads the file `ask`, one makes bash give the line back. */
const ASK = "\u001b[24;8~";
const GIVE = "\u001b[23;8~";
/**
 * Git Bash loses the first sign it gets after its terminal has changed its size, however late that is. Without its first
 * sign a key would be text in the line, and a command of the field would not run. This sign only sets the mark of bash.
 */
const LOST = "\0";
/** PowerShell loads its completion at the first use. */
const ANSWER_MS = 10_000;
/** After Ctrl+C a shell shows its prompt at once. */
const PROMPT_MS = 2000;
/** Ends every answer: the app may look at the file while the shell still writes it. */
const END = "\u0004";
/** Here a command begins, and a shell would name every program there is, which takes seconds. */
const NOTHING_BEGUN = /(?:^|[;&|(\n])[ \t]*$/;

/** The input field of the app gives commands to a shell and asks it about its line, see `ade.bash` and `ade.ps1`. */
export class ShellLine {
  /** The shell waits for a command in its own line editor, so the keys above do not get into a program. */
  ready = false;
  private fresh = false;
  private takes = false;
  /** Bash draws the prompt again after every key of the app, which says nothing new. */
  private again = false;
  private answered: ((given: boolean) => void) | undefined;
  private last: Promise<unknown> = Promise.resolve();
  /** The number of the last request. Every answer has a file of its own, as it may come after the next request. */
  private number = 0;
  /** The numbers of those `take` that came too late: the shell runs a line typed ahead and answers after it. */
  private missed: number[] = [];
  /** Somebody waits for the prompt after a line that was given up. */
  private prompted: (() => void) | undefined;
  private readonly powershell: boolean;
  private readonly write: (keys: string) => void;

  constructor(
    shell: string,
    private readonly folder: string,
    write: (keys: string) => void,
  ) {
    this.powershell = shell === "powershell" || shell === "pwsh";
    this.write = shell === "gitbash" ? (keys) => write(`${LOST}${keys}`) : write;
  }

  /** `takes`: the last prompt is one of a shell that knows the keys; another shell may run inside of it. */
  follow(marks: string[], takes: boolean): void {
    if (marks.includes("A")) this.takes = takes;
    for (const mark of marks) {
      if (this.isDrawnAgain(mark)) continue;
      if (mark === "K") this.answered?.(true);
      else if (mark === "D") this.fresh = true;
      else if (mark === "C") {
        this.ready = false;
        // A line typed ahead was entered just before: the shell answers only after its command.
        this.answered?.(false);
        this.prompted?.();
      }
      // A line editor also draws its prompt again after a line has been entered; the end of a command comes only once.
      else if (mark === "P" || (mark === "B" && this.fresh)) {
        this.ready = this.takes;
        this.fresh = false;
        this.prompted?.();
      }
    }
  }

  private isDrawnAgain(mark: string): boolean {
    const again = this.again && (mark === "P" || mark === "B");
    if (mark !== "K") this.again = mark === "E";
    return again;
  }

  /** A line has been entered past the field. */
  entered(): void {
    this.ready = false;
  }

  /** Puts the text into the line as it is and enters it, if `enter` is not false. */
  submit(text: string, enter = true): Promise<void> {
    return this.inTurn(async () => {
      if (!this.ready) throw new Error(t().shell.busy);
      if (enter) {
        this.ready = false;
        await this.request("run", text, text.length);
        this.write(`${ASK}\r`);
        return;
      }
      await this.ask(ASK, "put", text, text.length);
    });
  }

  /** Takes what is typed in the line of the shell itself; `null` if the shell does not wait for a command. */
  take(): Promise<string | null> {
    return this.inTurn(async () => {
      if (!this.ready) return null;
      const answer = await this.ask(ASK, "take");
      if (answer === null) {
        this.missed.push(this.number);
        return null;
      }
      // The shell takes the keys one after another, so what it had to say to the earlier ones is there by now.
      const earlier = await Promise.all(this.missed.map((number) => this.read(number)));
      this.missed = [];
      return [...earlier, answer].map((text) => text?.replace("\0", "") ?? "").join("");
    });
  }

  /** `again`: the same request has just changed nothing, and bash shows its names only then. */
  complete(text: string, place: number, again: boolean): Promise<Completion | null> {
    return this.inTurn(async () => {
      if (!this.ready || NOTHING_BEGUN.test(text.slice(0, place))) return null;
      if (this.powershell) {
        const reply = await this.ask(ASK, "complete", text, place);
        if (reply === null) return null;
        const [from, length, ...names] = reply.split("\0");
        return { from: Number(from), length: Number(length), names };
      }
      const answer = await this.ask(`${ASK}${again ? "\t\t" : "\t"}${GIVE}`, "complete", text, place);
      // What is in the line before the cursor now.
      return answer === null ? null : { from: 0, length: place, names: [answer.split("\0")[0]] };
    });
  }

  /** The commands the shell remembers, the last one at the end. */
  history(): Promise<string[] | null> {
    return this.inTurn(async () => {
      if (!this.ready) return null;
      const answer = await this.ask(ASK, "history");
      if (answer === null) return null;
      return this.powershell ? answer.split("\0").filter(Boolean) : readHistory(answer);
    });
  }

  /** Gives up the line, also one that goes on, clears the screen or ends the shell. */
  press(key: "cancel" | "clear" | "leave"): Promise<void> {
    return this.inTurn(async () => {
      if (!this.ready) return;
      if (key === "leave") return this.leave();
      if (key === "clear") {
        if (this.powershell) await this.ask(ASK, key);
        else this.write("\f");
        return;
      }
      if (this.powershell) await this.request(key);
      return this.cancel(this.powershell ? ASK : "\u0003");
    });
  }

  /** PowerShell has no key for it, and in some keyboard layouts takes Ctrl+D for a letter. */
  private async leave(): Promise<void> {
    if (!this.powershell) return this.write("\u0004");
    this.ready = false;
    await this.request("leave");
    this.write(`${ASK}\r`);
  }

  /** A terminal throws away what comes together with Ctrl+C, so the next request waits for the new prompt. */
  private async cancel(keys: string): Promise<void> {
    this.ready = false;
    let timer: NodeJS.Timeout | undefined;
    await new Promise<void>((resolve) => {
      this.prompted = resolve;
      timer = setTimeout(() => {
        // The shell keeps Ctrl+C to itself and still has the old prompt.
        this.ready = true;
        resolve();
      }, PROMPT_MS);
      this.write(keys);
    });
    clearTimeout(timer);
    this.prompted = undefined;
  }

  /** Every shell counts signs in its own way, so the place of the cursor is told by the two parts of the text. */
  private async request(kind: string, text = "", place = 0): Promise<void> {
    this.number++;
    // An earlier shell of this tab may have left one with this number.
    await rm(this.file(this.number), { force: true });
    const parts = [text.slice(0, place), text.slice(place)].map((part) => part.replace(/\r\n?/g, "\n"));
    await writeFile(join(this.folder, "ask"), `${kind}\n${this.number}\n${parts.join("\0")}`);
  }

  /** The answer to a request, `null` if the shell has started a command instead. */
  private async ask(keys: string, kind: string, text = "", place = 0): Promise<string | null> {
    let timer: NodeJS.Timeout | undefined;
    const answer = new Promise<string | null>((resolve, reject) => {
      const read = async () => {
        const given = await this.read(this.number);
        // Otherwise the mark belongs to an earlier request.
        if (given !== null) resolve(given);
      };
      this.answered = (given) => (given ? read().catch(reject) : resolve(null));
      timer = setTimeout(() => reject(new Error(t().shell.silent)), ANSWER_MS);
    });
    // The key of an earlier request may bring this one to the shell, so the answer can come before the key below.
    const asked = this.request(kind, text, place).then(() => {
      // A command may have started meanwhile, and the key would get into it.
      if (this.ready) this.write(keys);
    });
    try {
      return (await Promise.all([answer, asked]))[0];
    } finally {
      clearTimeout(timer);
      this.answered = undefined;
    }
  }

  private file(number: number): string {
    return join(this.folder, `answer-${number}`);
  }

  /** Takes the answer to a request; `null` if there is none or the shell still writes it. */
  private async read(number: number): Promise<string | null> {
    const text = await readFile(this.file(number), "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    if (!text.endsWith(END)) return null;
    await rm(this.file(number), { force: true });
    return text.slice(0, -END.length);
  }

  /** There is one file for all requests. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.last.then(work);
    this.last = result.catch(() => undefined);
    return result;
  }
}

/** Every command after its number; the further lines of a longer one have none. */
export function readHistory(list: string): string[] {
  const commands: string[] = [];
  let next: number | undefined;
  for (const line of list.replace(/\n$/, "").split("\n")) {
    const start = line.match(/^(\d+)\t[ *]/);
    const number = Number(start?.[1]);
    if (start && (next === undefined || number === next)) {
      commands.push(line.slice(start[0].length));
      next = number + 1;
    } else if (commands.length > 0) commands[commands.length - 1] += `\n${line}`;
  }
  return commands;
}
