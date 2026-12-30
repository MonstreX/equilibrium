const ESC = "\u001b";
const MARK = `${ESC}]133;`;
/** The mark is one of the app; the user may have others in the prompt. */
const OWN = new RegExp(`;input(?:\\u0007|${ESC}\\\\)$`);
const EXIT_CODE = /133;D;(-?\d+)/;
/** Switches of the terminal's modes: alternate screen, mouse, bracketed paste, cursor and others. */
const MODES = new RegExp(`${ESC}\\[\\?([0-9;]+)([hl])`, "g");
const LONGEST_MARK = 1000;
/** Keys such as the arrows. */
const SEQUENCES = new RegExp(`${ESC}(\\[[0-9;?]*[ -/]*[@-~]|O?.)`, "g");
const CONTROLS = /\p{Cc}/gu;
const LEADING_TEXT = new RegExp(`^(?:${ESC}\\[[0-9;?]*[hlm])*(\\P{Cc}+)`, "u");

/** Output of a terminal kept for a window that connects later. Only the last `limit` characters stay. */
export class Output {
  private text = "";
  /** Last state of every mode switched in the removed part. */
  private readonly modes = new Map<string, string>();
  /** Number of characters since the start of the terminal. */
  end = 0;

  constructor(private readonly limit = 2_000_000) {}

  /** Returns the position of `data` in the whole output. */
  append(data: string): number {
    const start = this.end;
    this.end += data.length;
    this.text += data;
    // Cut rarely and by lines: every cut copies the text, and a cut inside a sequence would show as garbage.
    if (this.text.length > this.limit * 1.5) {
      const from = this.text.length - this.limit;
      const line = this.text.indexOf("\n", from);
      // A full-screen program prints hardly any line ends; waiting for one would drop too much.
      const near = line >= 0 && line - from < this.limit / 2;
      this.cut(near ? line + 1 : from);
    }
    return start;
  }

  /** The kept text after the modes the program switched on before it. */
  read(): string {
    return [...this.modes].map(([mode, state]) => `${ESC}[?${mode}${state}`).join("") + this.text;
  }

  private cut(length: number): void {
    for (const [, numbers, state] of this.text.slice(0, length).matchAll(MODES)) {
      for (const mode of numbers.split(";")) {
        // The order counts: switching off one kind of mouse support switches off the others too.
        this.modes.delete(mode);
        this.modes.set(mode, state);
      }
    }
    this.text = this.text.slice(length);
  }
}

/**
 * An agent tells its state in the title of its window. Both turn a dot pattern at work. At rest Claude Code puts a
 * star there, and Codex nothing; when it needs an answer, it says so.
 */
const REST = "\u2733";
/** Both end with BEL or with ESC and a backslash. */
const EVENT = new RegExp(
  `${ESC}\\](?:133;([^\\u0007${ESC}])|[02];([${REST}\u2800-\u28ff]|\\[ [!.] \\] Action Required)?([^\\u0007${ESC}]*)|9;9;([^\\u0007${ESC}]+))[^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)`,
  "g",
);
/** The title Codex has here, see `CODEX_TITLE`: the beginning of the number of the conversation and its context. */
const CONVERSATION = /^[ |]*([0-9a-f]{8}-[0-9a-f-]{12,27})(?:\.\.\.)?(?: \| Context (\d{1,3})% used)?$/;
const UNFINISHED = new RegExp(`${ESC}\\](?:133|0|2|9;9);[^\\u0007${ESC}]*${ESC}?$`);
const STARTS = [MARK, `${ESC}]0;`, `${ESC}]2;`, `${ESC}]9;9;`];

/** What Codex tells about its conversation. */
export interface ShownConversation {
  /** Beginning of the number. */
  id: string;
  /** How much of the context is filled, 0-100. */
  context?: number;
}

/** Finds what shells and agents say about their state, also when it is split between two pieces of output. */
export class MarkScanner {
  /** Text after the last mark, or all the new text if there was no mark in it. */
  after = "";
  /** The folder a shell has named last (OSC 9;9). */
  folder: string | undefined;
  /** The conversation of the Codex that runs now. */
  conversation: ShownConversation | undefined;
  /**
   * The shell has said before its prompt that it takes commands from the input field of the app. Only a command ends
   * that: another shell may run then.
   */
  takesLines = false;
  /** Of the last command, once it has ended. cmd does not tell it. */
  exitCode: number | undefined;
  private rest = "";
  /** The last title was one of an agent that does something. */
  private active = false;

  /**
   * Letters of the marks (OSC 133) of the shell scripts: A - prompt, B - input, C - command started, D - finished,
   * P - the command goes on in another line, E - bash draws the prompt again, K - the answer to the app is ready.
   * From the title an agent gives its window: W - works, R - rests, Q - asks.
   */
  scan(data: string): string[] {
    const text = this.rest + data;
    const marks = [...text.matchAll(EVENT)];
    const last = marks.at(-1);
    const tail = last ? text.slice(last.index + last[0].length) : text;
    const open = tail.search(UNFINISHED);
    this.rest = open >= 0 ? tail.slice(open) : partialMark(tail);
    this.after = tail.slice(0, tail.length - this.rest.length);
    // Something else that only looks like a mark; waiting for its end would hold back all the output after it.
    if (this.rest.length > LONGEST_MARK) this.rest = "";
    const folder = marks.findLast(([, , , , name]) => name)?.[4];
    // The prompt that Windows Terminal recommends puts quotes around it.
    if (folder) this.folder = folder.replace(/^"(.+)"$/, "$1");
    return marks.flatMap(([mark, letter, sign, title, name]) => {
      if (letter) {
        if (!this.follow(mark, letter)) return [];
        this.conversation = undefined;
        this.active = false;
      }
      return letter ?? (name ? undefined : this.readTitle(sign, title)) ?? [];
    });
  }

  /**
   * Whether the mark counts. Until the next command only those of the app do: bash draws the prompt, or only its last
   * line, again after every request, and a `D` of the user there would look like the end of a command. A `C` may come
   * from a hook of the user that runs before every command, also before those of a request.
   */
  private follow(mark: string, letter: string): boolean {
    const own = OWN.test(mark);
    const counts = own || !this.takesLines || letter === "K";
    if (letter === "D" && own) this.takesLines = true;
    if (letter === "C" && counts) this.takesLines = false;
    if ("CD".includes(letter) && counts) {
      const [, code] = mark.match(EXIT_CODE) ?? [];
      this.exitCode = code === undefined ? undefined : Number(code);
    }
    return counts;
  }

  /** A plain title means something only after one of an agent at work: shells and other programs set titles too. */
  private readTitle(sign: string | undefined, title: string): string | undefined {
    const [, id, context] = title.match(CONVERSATION) ?? [];
    if (id) this.conversation = { id, ...(context ? { context: Number(context) } : {}) };
    const wasActive = this.active || id !== undefined;
    this.active = sign !== undefined && sign !== REST;
    if (sign === undefined) return wasActive ? "R" : undefined;
    if (sign === REST) return "R";
    return sign.startsWith("[") ? "Q" : "W";
  }
}

const TITLE = new RegExp(`${ESC}\\]0;([^\\u0007${ESC}]*)(?:\\u0007|${ESC}\\\\)`, "g");
const LONGEST_TITLE = 10_000;

/**
 * Tells by the title whether cmd has finished what the user entered. While a command or a batch file runs, cmd adds it
 * to the title, and takes it away before its own prompt, but not before the prompts inside of a batch file.
 */
export class TitleScanner {
  finished = false;
  /** The title names a command, so it has not ended yet, or it is a cmd of its own that waits for the user. */
  running = false;
  private title = "";
  /** The title cmd has while it waits. */
  private waiting: string | undefined;
  private rest = "";

  scan(data: string): void {
    const text = this.rest + data;
    let end = 0;
    for (const match of text.matchAll(TITLE)) {
      this.change(match[1]);
      end = match.index + match[0].length;
    }
    const open = text.lastIndexOf(ESC);
    // The end of the text may be the beginning of a title, or of the two characters that end one.
    const start = text.indexOf(`${ESC}]0;`, end);
    this.rest = start >= 0 ? text.slice(start) : open >= end && text.length - open < 4 ? text.slice(open) : "";
    if (this.rest.length > LONGEST_TITLE) this.rest = "";
  }

  private change(title: string): void {
    this.finished = title === this.waiting || this.title.startsWith(`${title} - `);
    if (this.finished) this.waiting = title;
    this.running = !this.finished && title.startsWith(`${this.waiting ?? this.title} - `);
    this.title = title;
  }
}

const MESSAGES = new RegExp(`${ESC}\\][^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)`, "g");

function lastLine(output: string): string {
  const last = output.slice(output.lastIndexOf("\n") + 1).replace(MESSAGES, "");
  return typedText(last.slice(last.lastIndexOf("\r") + 1)).trim();
}

/**
 * The end of a question, or a list of its answers: `[Y/n]`, `? (y or n)`. Other brackets count steps, `[1/3]`, or name
 * something. The dots are those of `pause` in cmd, in any language.
 */
const QUESTION = /[?:>]$|[[(](?:\p{L}|yes|no)(?:[/|,][^\s\])/|,]+)+[\])]|\?\s*(?:\([^()]+\)|\[[^[\]]+\])$|\. \. \.$/iu;

/** Whether the last line looks like a question, `Update? [Y/n]` or `Password:`. */
export function asksSomething(output: string): boolean {
  return QUESTION.test(lastLine(output));
}

/** Follows a question of a shell while its answer is typed: the line no longer looks like a question then. */
export class QuestionScanner {
  private asked = "";

  isOpen(output: string): boolean {
    return asksSomething(output) || (this.asked !== "" && lastLine(output).startsWith(this.asked));
  }

  /** Says whether a key is a part of the answer. */
  answer(output: string): boolean {
    if (!this.isOpen(output)) return false;
    const line = lastLine(output);
    if (!this.asked || !line.startsWith(this.asked)) this.asked = line;
    return true;
  }
}

/** What the user has typed, without keys that are no text. */
export function typedText(data: string): string {
  return data.replace(SEQUENCES, "").replace(CONTROLS, "");
}

/** The text that comes before any movement of the cursor; colours and modes do not count. */
export function leadingText(data: string): string {
  return data.match(LEADING_TEXT)?.[1] ?? "";
}

/** The end of `text` that may be the beginning of a mark or a title. */
function partialMark(text: string): string {
  const end = text.slice(Math.max(0, text.lastIndexOf(ESC)));
  return STARTS.some((start) => end !== "" && start.startsWith(end)) ? end : "";
}

/** Whether an agent has run in the shell: its title says so, and the next prompt means that it has ended. */
export function agentRuns(marks: string[], before: boolean): boolean {
  return marks.reduce((runs, mark) => "RWQ".includes(mark) || (runs && mark === "C"), before);
}
