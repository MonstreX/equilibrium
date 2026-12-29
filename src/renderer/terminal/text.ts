import { powershellQuote, quoteForCmd, shellQuote } from "@shared/quote";
import { t } from "@shared/texts";

const ESC = "\u001b";

/** Text from outside must not carry terminal sequences, for example one that ends the paste early. */
export function cleanPaste(text: string): string {
  return text.replaceAll(ESC, "");
}

/** What a key of the terminal types, or nothing: the arrows, Enter and Ctrl with a letter are no text. */
export function plainText(keys: string): string {
  return /^\p{Cc}/u.test(keys) ? "" : keys;
}

/** A paste as the terminal gives it to a shell that wants to know where it begins and ends. */
const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";

/** Does with a text what the keys of a terminal say, up to Enter. */
export function typeInto(text: string, keys: string[]): { text: string; entered: boolean; rest: string[] } {
  let line = text;
  for (const [at, key] of keys.entries()) {
    if (key === "\r") return { text: line, entered: true, rest: keys.slice(at + 1) };
    if (key === "\u007f") line = [...line].slice(0, -1).join("");
    else if (key === "\u0003") line = "";
    else if (key.startsWith(PASTE_START)) line += key.slice(PASTE_START.length).replace(PASTE_END, "");
    else line += plainText(key);
  }
  return { text: line.replace(/\r\n?/g, "\n"), entered: false, rest: [] };
}

export function hasSeveralLines(text: string): boolean {
  return /[\r\n]/.test(text);
}

/** How long something took, from seconds. */
export function duration(seconds: number): string {
  const words = t().terminal;
  const spent = Math.max(0, seconds);
  if (spent < 0.9995) return words.milliseconds(Math.round(spent * 1000));
  if (spent < 9.95) return words.tenths(spent);
  const whole = Math.round(spent);
  if (whole < 60) return words.seconds(whole);
  const minutes = Math.floor(whole / 60);
  return minutes < 60 ? words.minutes(minutes, whole % 60) : words.hours(Math.floor(minutes / 60), minutes % 60);
}

/** Quotes a path so that `shell` takes it literally, whatever characters are in it. */
export function quotePath(shell: string, path: string): string {
  if (/^[\p{L}\p{N}_.:\\/+-]+$/u.test(path)) return path;
  if (shell === "cmd") return quoteForCmd(path);
  if (shell === "powershell" || shell === "pwsh") return powershellQuote(path);
  return shellQuote(path);
}

/** Text a program puts into the clipboard with OSC 52, or null: reading the clipboard ("?") is not allowed. */
export function clipboardText(payload: string): string | null {
  const encoded = payload.slice(payload.indexOf(";") + 1);
  if (!encoded || encoded === "?") return null;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** The part of a piece of output that has not been shown yet; `shown` is the position already reached. */
export function unseenPart(data: string, start: number, shown: number): string {
  return start >= shown ? data : data.slice(shown - start);
}
