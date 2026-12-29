import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SessionStoreEntry } from "@anthropic-ai/claude-agent-sdk";

/** Claude Code keeps these in the folder of the conversation, beside its file. */
const ARCHIVED = "archived.json";
const NAMED = "custom-title.json";

async function readBeside(folder: string, name: string): Promise<Record<string, unknown>> {
  try {
    return Object(JSON.parse(await readFile(join(folder, name), "utf8")));
  } catch {
    // There is none, or it is not one of Claude Code.
    return {};
  }
}

/** When it was put into the archive. */
export async function archivedAt(folder: string): Promise<number | undefined> {
  const { archived, at } = await readBeside(folder, ARCHIVED);
  return archived === true ? Date.parse(String(at)) || 0 : undefined;
}

export async function markArchived(folder: string, archived: boolean): Promise<void> {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, ARCHIVED), JSON.stringify({ archived, at: new Date().toISOString() }));
}

export async function keptTitle(folder: string): Promise<string | undefined> {
  const { customTitle } = await readBeside(folder, NAMED);
  return (typeof customTitle === "string" && customTitle.trim()) || undefined;
}

/** Texts that Claude Code itself puts into the place of a message; a command of the user begins with the first two. */
const NOT_TYPED = /^\s*(?:<(?!command-message>|bash-input>)[a-z][\w-]*[\s>]|\[Request interrupted by user[^\]]*\])/;
/** Parts that Claude Code or an editor adds to a message, also to one that is marked as typed. */
const ADDED = /^\s*<(?:system-reminder|task-notification|ide_\w+|local-command-[\w-]+|bash-std\w+)[\s>]/;
/** Marks of entries that nobody has typed, the same as in the library. */
const NOTES = [
  ...["isMeta", "isCompactSummary", "isSidechain", "isVirtual", "isVisibleInTranscriptOnly", "toolUseResult"],
  ...["textNotTyped", "handedOff", "queueSkipAttachments", "wakeupSource", "scheduledTaskId", "persist"],
];
/** Who has begun the turn, if it was the user. */
const TURNS: unknown[] = [undefined, "human", "sdk", "unknown"];

interface Said {
  content?: unknown;
  origin?: { kind?: unknown };
}

/** A message of the user, or one that waited in the queue while the agent was working. */
function saidIn(entry: SessionStoreEntry): Said | undefined {
  if (entry.type === "user") {
    if (NOTES.some((note) => entry[note]) || !TURNS.includes(entry.turnOrigin)) return undefined;
    return { content: Object(entry.message).content, origin: entry.origin as Said["origin"] };
  }
  const { type, prompt, origin, isMeta, commandMode = "prompt" } = Object(entry.attachment);
  const isQueued = entry.type === "attachment" && type === "queued_command" && !isMeta && !entry.isSidechain;
  return isQueued && (commandMode === "prompt" || commandMode === "bash") ? { content: prompt, origin } : undefined;
}

function isTyped(text: unknown, isMarked: boolean): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  return isMarked ? !text.trimStart().startsWith("<command-name>") : !NOT_TYPED.test(text);
}

/** Whether the user has sent this. */
function isMessage({ content, origin }: Said): boolean {
  if (origin && origin.kind !== "human") return false;
  const parts = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  if (parts.some((part) => part?.type === "tool_result")) return false;
  return parts.some(
    (part) => part?.type === "image" || part?.type === "document" || isTyped(part?.text, origin !== undefined),
  );
}

/** What the user has typed in this entry, without what was added by Claude Code or an editor. */
export function typedText(entry: SessionStoreEntry): string {
  const said = saidIn(entry);
  if (!said || !isMessage(said)) return "";
  const { content, origin } = said;
  const texts = Array.isArray(content) ? content.map((part) => part?.text) : [content];
  return texts.filter((text) => isTyped(text, origin !== undefined) && !ADDED.test(text)).join("\n");
}

/** A command as the user has typed it, out of the marks Claude Code keeps it with. */
export function commandIn(text: string): string | undefined {
  const command = text.match(/<command-name>\/?(.*?)<\/command-name>/);
  if (!command) return undefined;
  const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1].trim();
  return `/${command[1]}${args ? ` ${args}` : ""}`;
}

/** A message that was sent later takes a conversation out of the archive. */
export function isSentAfter(at: number, entries: SessionStoreEntry[]): boolean {
  return entries.some((entry) => {
    const said = saidIn(entry);
    return said !== undefined && isMessage(said) && Date.parse(String(entry.timestamp)) > at;
  });
}
