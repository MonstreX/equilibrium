import { t } from "@shared/texts";
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { drawIcon } from "../icons/Icon";
import { copyText } from "../state";
import { textBetween } from "./cells";
import { duration } from "./text";

interface Block {
  decoration: IDecoration | undefined;
  /** Where the output begins. */
  output: IMarker;
  /** Unix seconds, as the shell tells them; older versions of bash and some settings of it do not. */
  began: number;
  /** The same by the clock of the app; unknown for a command that is only shown again. */
  seen: number;
}

/** The time of a shell; some languages put a comma into it. */
const seconds = (text: string | undefined) => Number((text || "x").replace(",", "."));

/** Shows where every command of a shell begins, how it has ended and how long it took, and copies its output. */
export class Blocks {
  private current: Block | undefined;
  /** What the ended blocks say is written once more after a change of the language. */
  private readonly sayings = new Set<() => void>();

  constructor(private readonly terminal: Terminal) {}

  /** `top` is the first row of the prompt the command stays with. `past`: the output is from before. */
  mark(letter: string, args: string[], top: IMarker | undefined, past: boolean): void {
    const now = past ? Number.NaN : Date.now() / 1000;
    if (letter === "C") this.begin(args[0], top, now);
    else if (letter === "D") this.end(args[0], args[1], now);
    // A new prompt without an end: the shell has been changed for another one.
    else if (letter === "A") this.current = undefined;
  }

  translate(): void {
    for (const say of this.sayings) say();
  }

  reset(): void {
    this.current = undefined;
  }

  private begin(time: string | undefined, top: IMarker | undefined, now: number): void {
    // Several lines entered at once make one block. The shell of the user may have marks of its own, without the time.
    if (this.current) {
      if (Number.isNaN(this.current.began)) this.current.began = seconds(time);
      return;
    }
    const { buffer } = this.terminal;
    const here = buffer.active.baseY + buffer.active.cursorY;
    const output = this.terminal.registerMarker(0);
    if (!output) return;
    const row = top && !top.isDisposed ? top.line : here;
    const start = this.terminal.registerMarker(row - here);
    const decoration = start && this.terminal.registerDecoration({ marker: start, layer: "top" });
    decoration?.onRender((element) => element.classList.add("command-block"));
    this.current = { decoration, output, began: seconds(time), seen: now };
  }

  private end(code: string | undefined, time: string | undefined, now: number): void {
    const block = this.current;
    this.current = undefined;
    const { active } = this.terminal.buffer;
    const end = this.terminal.registerMarker(0);
    if (!block?.decoration || !end) return;
    const column = active.cursorX;
    const told = seconds(time) - block.began;
    const { facts, say } = factsOf(code, Number.isNaN(told) ? now - block.seen : told, () => {
      // The oldest rows go first, so the output may have lost its beginning.
      const from = block.output.isDisposed ? 0 : block.output.line;
      if (end.isDisposed) return;
      const text = textBetween(this.terminal.buffer.normal, from, end.line, column);
      if (text) copyText(text);
    });
    if (code && code !== "0") facts.classList.add("command-block__facts--failed");
    const show = (element: HTMLElement) => {
      if (facts.parentElement !== element) element.append(facts);
    };
    if (block.decoration.element) show(block.decoration.element);
    block.decoration.onRender(show);
    this.sayings.add(say);
    block.decoration.onDispose(() => this.sayings.delete(say));
  }
}

/** The end of a block, made once and shown again whenever its row is on the screen. */
function factsOf(code: string | undefined, took: number, copy: () => void): { facts: HTMLElement; say(): void } {
  const facts = document.createElement("span");
  facts.className = "command-block__facts";
  const words = document.createElement("span");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "command-block__copy";
  button.append(drawIcon("copy"));
  // The terminal would begin a selection here.
  button.addEventListener("mousedown", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener("click", copy);
  facts.append(words, button);
  const say = () => {
    const parts = [
      code && code !== "0" ? t().terminal.exitCode(code) : "",
      Number.isFinite(took) ? duration(took) : "",
    ];
    words.textContent = parts.filter(Boolean).join(" · ");
    button.title = t().terminal.copyOutput;
    button.ariaLabel = t().terminal.copyOutput;
  };
  say();
  return { facts, say };
}
