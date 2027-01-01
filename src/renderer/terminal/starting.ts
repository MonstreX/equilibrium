import type { Terminal } from "@xterm/xterm";

type Screen = Pick<Terminal, "buffer" | "rows" | "onKey" | "onWriteParsed">;

function hasText({ buffer: { active }, rows }: Screen): boolean {
  if (active.baseY > 0) return true;
  for (let row = 0; row < rows; row++) if (active.getLine(row)?.translateToString(true).trim()) return true;
  return false;
}

/**
 * Tells when the shell is there. The console of Windows writes orders long before the shell writes a word, so only text
 * counts. A shell may also have an empty prompt, and then the first key ends the waiting.
 */
export class Starting {
  private listening: { dispose(): void }[] = [];

  constructor(
    private readonly terminal: Screen,
    private readonly tell: (started: boolean) => void,
  ) {
    this.listen();
  }

  /** Another shell takes the place of the one that has ended; the screen is empty. */
  again(): void {
    this.dispose();
    this.tell(false);
    this.listen();
  }

  dispose(): void {
    for (const one of this.listening) one.dispose();
    this.listening = [];
  }

  private listen(): void {
    const end = () => {
      this.dispose();
      this.tell(true);
    };
    this.listening = [
      this.terminal.onWriteParsed(() => {
        if (hasText(this.terminal)) end();
      }),
      this.terminal.onKey(end),
    ];
  }
}
