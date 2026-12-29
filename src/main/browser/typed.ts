const ESC = "\u001b";
/** Keys without a sign of their own and what a terminal reports by itself. A pasted text stays. */
const SEQUENCES = new RegExp(
  `${ESC}(?:\\[[\\d;?<>=]*[A-Za-z~]|O[A-Za-z]|[\\]P][^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)|[^\\[\\]OP\\u007f])`,
  "g",
);
const LONGEST = 1000;

/**
 * What the user has typed for an agent in a terminal since the last Enter, but not the text itself: "a" for a sign, "0"
 * for a digit. Nobody else knows whether Enter sends a message or only answers a question of the agent.
 */
export class Typed {
  private kinds = "";
  private escaped = false;

  /**
   * Returns whether a message has been sent. Digits and a single letter may be answers, which many agents take without
   * Enter.
   */
  add(data: string): boolean {
    // Esc twice empties the field of an agent.
    if (data === ESC + ESC || (data === ESC && this.escaped)) this.kinds = "";
    this.escaped = data === ESC && !this.escaped;
    const keys = data.replaceAll(`${ESC}\u007f`, "\u0017").replaceAll(`${ESC}[3~`, "\u007f");
    for (const key of keys.replace(SEQUENCES, "")) this.press(key);
    // With Alt it only begins a new line.
    if (!data.endsWith("\r") || data.endsWith(`${ESC}\r`)) return false;
    const sent = /a.*a/.test(this.kinds);
    this.kinds = "";
    return sent;
  }

  private press(key: string): void {
    if (key === "\u007f") this.kinds = this.kinds.slice(0, -1);
    // Ctrl with Backspace or W takes a word away, Ctrl with C, K or U everything, as far as anybody can tell from here.
    else if (key === "\b" || key === "\u0017") this.kinds = this.kinds.replace(/[^ ]* *$/, "");
    else if (["\u0003", "\u000b", "\u0015"].includes(key)) this.kinds = "";
    else if (/\s/.test(key)) this.kinds += " ";
    else if (/\P{Cc}/u.test(key)) this.kinds += /\d/.test(key) ? "0" : "a";
    this.kinds = this.kinds.slice(-LONGEST);
  }
}
