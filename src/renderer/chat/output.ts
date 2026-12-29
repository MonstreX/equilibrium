import { languageOf } from "../code/language";
import { shellOf } from "./tools";

/** The language a tool takes its commands in, if it runs commands. */
export function commandLanguage(name: string, { command }: Record<string, unknown>): string | undefined {
  if (name === "Bash") return "bash";
  if (name === "PowerShell") return "powershell";
  if (name !== "CodexCommand") return undefined;
  const shell = shellOf(String(command ?? ""))?.name;
  return shell === "powershell" || shell === "pwsh" ? "powershell" : "bash";
}

export interface Reading {
  text: string;
  language?: string;
  /** Numbers of the lines, if the agent has got them together with a part of a file. */
  numbers?: string[];
  /** What follows the file: remarks for the agent. */
  rest?: string;
}

/** Claude reads a file as `  12→text` or `12<tab>text`. The text may hold signs that end a line in other programs. */
const NUMBERED = /^ *(\d+)(?:→|\t)([^\n]*)$/;

function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Finds out what the answer of a tool is written in. `file` is the one the tool has worked with. */
export function readOutput(result: string, file: string | undefined): Reading {
  const lines = result.split("\n");
  const found = lines.findIndex((line) => !NUMBERED.test(line));
  const count = found < 0 ? lines.length : found;
  if (file && count > 0) {
    const parts = lines.slice(0, count).map((line) => line.match(NUMBERED) ?? ["", "", line]);
    return {
      text: parts.map(([, , text]) => text).join("\n"),
      numbers: parts.map(([, number]) => number),
      language: languageOf(file),
      rest: lines.slice(count).join("\n").trim() || undefined,
    };
  }
  if (/^diff --git /m.test(result)) return { text: result, language: "diff" };
  return { text: result, language: isJson(result) ? "json" : undefined };
}
