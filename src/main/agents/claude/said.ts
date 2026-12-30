import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";
import { withoutHistory } from "../../chat/earlier";
import type { SaidText } from "../../chat/text-lines";
import { commandIn, typedText } from "./archive";

const MESSAGES = ["user", "assistant", "queued_command"].map((type) => Buffer.from(`"type":"${type}"`));
/** Results of actions take most of a file. Inside of a text these letters stand with backslashes. */
const RESULT = Buffer.from('"type":"tool_result"');

function answerIn({ isSidechain, message }: SessionStoreEntry): string {
  const { content, model } = Object(message);
  // Claude Code signs its own notes, such as those about errors, with a name in such brackets.
  if (isSidechain || String(model).startsWith("<") || !Array.isArray(content)) return "";
  return content.flatMap((part) => (part?.type === "text" ? [String(part.text)] : [])).join("\n");
}

/** Without what the user has run in the shell: the output of programs is not there either. */
function questionIn(entry: SessionStoreEntry): string {
  const text = typedText(entry);
  return text.trimStart().startsWith("<bash-input>") ? "" : (commandIn(text) ?? text);
}

/** What somebody has said in a line of the file, without actions, thoughts and the notes of Claude Code. */
export function saidToClaude(line: Buffer): SaidText | undefined {
  if (line.includes(RESULT) || !MESSAGES.some((mark) => line.includes(mark))) return undefined;
  const entry: SessionStoreEntry = JSON.parse(line.toString("utf8"));
  const isMine = entry.type !== "assistant";
  const text = (isMine ? withoutHistory(questionIn(entry)) : answerIn(entry)).trim();
  return text ? { text, isMine, at: Date.parse(String(entry.timestamp)) || undefined } : undefined;
}
