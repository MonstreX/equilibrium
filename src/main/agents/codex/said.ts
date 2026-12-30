import { withoutHistory } from "../../chat/earlier";
import type { SaidText } from "../../chat/text-lines";

/** Stands at the beginning of a line, */
const ANSWER = Buffer.from('"response_item"');
const BEGINNING = 400;
/** and this somewhere in it. Actions and their results are of other types. */
const MESSAGE = Buffer.from('"type":"message"');
/** Codex puts its own notes into the name of the user: the state of the system, the rules, skills, names of pictures. */
const NOT_TYPED = /^\s*(?:<\/?(?:[a-z]+(?:_[a-z]+)+|skill|image)[\s>]|# AGENTS\.md)/;

/** What somebody has said in a line of the file, without actions, thoughts and the notes of Codex. */
export function saidToCodex(line: Buffer): SaidText | undefined {
  if (!line.subarray(0, BEGINNING).includes(ANSWER) || !line.includes(MESSAGE)) return undefined;
  const { timestamp, payload } = JSON.parse(line.toString("utf8"));
  if (payload?.type !== "message" || !["user", "assistant"].includes(payload.role)) return undefined;
  const isMine = payload.role === "user";
  const parts: unknown[] = Array.isArray(payload.content) ? payload.content : [];
  const texts = parts.map((part) => Object(part).text).filter((text) => typeof text === "string");
  const said = texts.filter((one) => !isMine || !NOT_TYPED.test(one)).join("\n");
  const text = (isMine ? withoutHistory(said) : said).trim();
  return text ? { text, isMine, at: Date.parse(timestamp) || undefined } : undefined;
}
