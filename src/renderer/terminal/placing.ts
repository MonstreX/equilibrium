import type { Terminal } from "@xterm/xterm";
import type { Prompt } from "./prompt";

export interface Sizes {
  /** Height of the area for the terminal. */
  area: number;
  /** Height of the input field at its bottom, 0 without one. */
  field: number;
  row: number;
}

/**
 * How far the screen of the terminal is moved, in pixels. The output ends right above the field, as it does in a chat;
 * the row of the prompt is behind the field, which shows the same prompt.
 */
export function screenOffset({ area, field, row }: Sizes, usedRows: number): number {
  return Math.round(area - field - usedRows * row);
}

/** Rows of the screen with something on them. */
function filledRows(terminal: Terminal): number {
  const buffer = terminal.buffer.active;
  for (let y = terminal.rows - 1; y > buffer.cursorY; y--) {
    if (buffer.getLine(buffer.baseY + y)?.translateToString(true)) return y + 1;
  }
  return buffer.cursorY + 1;
}

/** Keeps the output of a terminal with an input field at the bottom of its area. */
export class Placing {
  private field: HTMLElement | null = null;
  private readonly observer = new ResizeObserver(() => this.place());
  private offset = 0;
  /** This shell has had a field; the others stay as they are. */
  private used = false;

  constructor(
    private readonly terminal: Terminal,
    private readonly host: HTMLElement,
    private readonly prompt: Prompt,
  ) {
    terminal.onRender(() => this.place());
    terminal.onScroll(() => this.place());
  }

  dispose(): void {
    this.observer.disconnect();
  }

  reset(): void {
    this.used = false;
    this.place();
  }

  setField(field: HTMLElement | null): void {
    if (this.field) this.observer.unobserve(this.field);
    this.field = field;
    if (field) this.observer.observe(field);
    this.place();
  }

  place(): void {
    const { element } = this.terminal;
    if (!element) return;
    this.tellSizes();
    const offset = this.wanted();
    if (offset === this.offset) return;
    this.offset = offset;
    element.style.transform = offset === 0 ? "" : `translateY(${offset}px)`;
  }

  /** The field has the same grid of letters as the output above it. */
  private tellSizes(): void {
    const screen = this.terminal.element?.querySelector(".xterm-screen");
    const { style } = this.host.parentElement ?? this.host;
    style.setProperty("--terminal-width", `${this.host.clientWidth}px`);
    if (!screen?.clientHeight) return;
    style.setProperty("--terminal-row", `${screen.clientHeight / this.terminal.rows}px`);
    style.setProperty("--terminal-cell", `${screen.clientWidth / this.terminal.cols}px`);
  }

  private wanted(): number {
    const buffer = this.terminal.buffer.active;
    this.used ||= this.prompt.phase !== "closed";
    // Who reads older output must be able to see its first rows as well, and a full-screen program has all the area.
    if (!this.used || buffer.type === "alternate" || buffer.viewportY < buffer.baseY) return 0;
    const screen = this.terminal.element?.querySelector(".xterm-screen");
    const row = (screen?.clientHeight ?? 0) / this.terminal.rows;
    if (!row) return this.offset;
    const field = this.field?.offsetHeight ?? 0;
    const sizes = { area: this.host.clientHeight, field, row };
    if (!this.prompt.isOpen) return screenOffset(sizes, filledRows(this.terminal));
    const { top } = this.prompt;
    const place = top && !top.isDisposed ? top.line - buffer.baseY : buffer.cursorY;
    return screenOffset(sizes, place);
  }
}
