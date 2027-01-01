import { randomUUID } from "node:crypto";
import { t } from "@shared/texts";
import type { ChatImage, ChatItem } from "@shared/types";

type ToolItem = Extract<ChatItem, { type: "tool" }>;
type SaidItem = Extract<ChatItem, { type: "text" | "thinking" | "user" }>;

const MAX_RESULT = 100_000;

export interface Block {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
  uri?: string;
  resource?: { uri?: string; text?: string };
}

type ToolPart =
  | { type: "content"; content: Block }
  | { type: "diff"; path: string; oldText?: string | null; newText: string }
  | { type: "terminal" };

/** An action, or what has changed in it since the agent has told it. */
export interface AcpTool {
  toolCallId: string;
  title?: string | null;
  kind?: string | null;
  status?: string | null;
  content?: ToolPart[] | null;
  locations?: { path: string }[] | null;
  rawInput?: unknown;
}

export interface AcpUpdate extends Partial<Omit<AcpTool, "content">> {
  sessionUpdate: string;
  messageId?: string | null;
  content?: unknown;
  entries?: { content: string; status: string }[];
}

type Input = Record<string, unknown>;

const isObject = (value: unknown): value is Input =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
/** Agents name the same thing in their own ways. */
const first = (input: Input, ...names: string[]) => names.map((name) => text(input[name])).find(Boolean);

const short = (long: string) =>
  long.length > MAX_RESULT ? `${long.slice(0, MAX_RESULT)}\n${t().conversation.onlyStart}` : long;

const PICTURES: string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function imageOf({ type, data, mimeType = "" }: Block): ChatImage | undefined {
  if (type !== "image" || !data || !PICTURES.includes(mimeType)) return undefined;
  return { mediaType: mimeType as ChatImage["mediaType"], base64: data };
}

/** What stands for a part of a message that is no text. */
function wordsOf({ type, text: said, uri, resource }: Block): string {
  if (said !== undefined) return said;
  if (type === "image") return t().conversation.image;
  return resource?.uri ?? uri ?? "";
}

type Described = Pick<ToolItem, "name" | "input">;

const quoted = (word: unknown) => (/^[^\s"]+$/.test(String(word)) ? String(word) : JSON.stringify(word));

/** The window describes and draws the actions it knows by name, see `renderer/chat/tools.ts`. */
const KINDS: Record<string, (tool: AcpTool, input: Input, path: string | undefined) => Described | undefined> = {
  execute: ({ title }, input) => {
    const { command = input.cmd } = input;
    const asked = Array.isArray(command) ? command.map(quoted).join(" ") : (command ?? title);
    // The title must not stand in the place of a command that is told in another way.
    return typeof asked === "string" ? { name: "Bash", input: { ...input, command: asked } } : undefined;
  },
  read: (_tool, input, path) => (path ? { name: "Read", input: { ...input, file_path: path } } : undefined),
  edit: (_tool, input, path) => {
    const whole = first(input, "content", "text");
    if (!whole || !path) return undefined;
    const rest = Object.entries(input).filter(([, value]) => value !== whole && value !== path);
    return { name: "Write", input: { ...Object.fromEntries(rest), file_path: path, content: whole } };
  },
  search: ({ title }, input, path) => {
    const pattern = first(input, "pattern", "query", "regex") ?? title;
    return { name: "Grep", input: { ...input, pattern, ...(path ? { path } : {}) } };
  },
  fetch: (_tool, input) => (text(input.url) ? { name: "WebFetch", input } : undefined),
};

const slashes = (path: string) => path.replaceAll("\\", "/");

/** The files that the description does not name: the user must not allow what is not shown. */
function otherFiles(all: (string | undefined)[], named: string[]): Input {
  const known = new Set(named.map(slashes));
  const files = new Set(all.filter((path): path is string => path !== undefined && !known.has(slashes(path))));
  return files.size > 0 ? { files: [...files] } : {};
}

/** Changes are shown whatever the agent calls the action. */
function describeDiffs({ kind, title, content, locations }: AcpTool, input: Input, path?: string) {
  const edits = (content ?? []).flatMap((part) =>
    part.type === "diff" ? { file_path: part.path, old_string: part.oldText ?? "", new_string: part.newText } : [],
  );
  if (edits.length === 0) return undefined;
  const asked = kind === "edit" ? {} : { ...input, ...(title ? { action: title } : {}) };
  const changed = edits.length > 1 ? { edits } : edits[0];
  const named = edits.map(({ file_path }) => file_path);
  // The model may have given a path from the project on, and the agent has made it a full one.
  const isNamed = path && named.some((one) => slashes(one).endsWith(`/${slashes(path).replace(/^\.\//, "")}`));
  // The old place of a file that is moved is only among these.
  const all = [isNamed ? undefined : path, ...(locations ?? []).map((one) => one.path)];
  return { name: edits.length > 1 ? "AcpEdit" : "Edit", input: { ...asked, ...changed, ...otherFiles(all, named) } };
}

const CHANGES = ["edit", "delete", "move"];

/** The action in the words of the window. */
export function describeAcpTool(tool: AcpTool): Described {
  const input = isObject(tool.rawInput) ? tool.rawInput : {};
  const own = first(input, "file_path", "filePath", "path", "abs_path");
  const changes = describeDiffs(tool, input, own);
  if (changes) return changes;
  const places = tool.locations?.map((one) => one.path) ?? [];
  const path = own ?? places[0];
  const { name, input: shown } = KINDS[tool.kind ?? ""]?.(tool, input, path) ?? {
    ...{ name: tool.title || t().agents.action, input: path && !input.path ? { ...input, path } : input },
  };
  const others = path && CHANGES.includes(tool.kind ?? "") ? otherFiles(places, [path]) : {};
  return { name, input: { ...shown, ...others } };
}

/** What the agent says about an action, or what has come of it. */
export function resultOf({ content }: AcpTool): string | undefined {
  const said = (content ?? []).flatMap((part) => (part.type === "content" ? part.content : []));
  // A picture that can be shown stands beside the words.
  const parts = said.filter((block) => !imageOf(block)).map(wordsOf);
  return parts.filter(Boolean).join("\n") || undefined;
}

function imagesOf({ content }: AcpTool): ChatImage[] {
  return (content ?? []).flatMap((part) => (part.type === "content" ? (imageOf(part.content) ?? []) : []));
}

const STATUS: Record<string, ToolItem["status"]> = { completed: "done", failed: "error" };

const SAID: Record<string, SaidItem["type"]> = {
  agent_message_chunk: "text",
  agent_thought_chunk: "thinking",
  user_message_chunk: "user",
};

/** Turns what the agent tells about a conversation into items of the chat. */
export class AcpReader {
  /** The agent may give the same numbers to other conversations and other starts. */
  private readonly prefix = randomUUID().slice(0, 8);
  private readonly tools = new Map<string, AcpTool>();
  /** What is being said: the next piece of it is added at the end. */
  private open: { item: SaidItem; messageId: string | undefined } | undefined;
  private count = 0;

  read(update: AcpUpdate): ChatItem[] {
    const said = SAID[update.sessionUpdate];
    if (said) return isObject(update.content) ? this.say(said, update, update.content as unknown as Block) : [];
    if (update.sessionUpdate === "plan") return [...this.finishText(), this.plan(update.entries ?? [])];
    if (!update.sessionUpdate.startsWith("tool_call") || !update.toolCallId) return [];
    return [...this.finishText(), this.tool(update as AcpTool)];
  }

  /** The action a permission is asked for, with all that is known of it. */
  known(tool: AcpTool): AcpTool {
    const before = this.tools.get(tool.toolCallId);
    // Only what the agent names has changed. Some end an action with an empty title, though it had one.
    const isTold = (value: unknown) => value !== undefined && value !== null && value !== "";
    const told = Object.fromEntries(Object.entries(tool).filter(([, value]) => isTold(value)));
    return { ...before, ...told } as AcpTool;
  }

  /** The turn is over: what has not been completed never will be. */
  finish(): ChatItem[] {
    const stopped = [...this.tools.values()]
      .map((tool) => this.item(tool))
      .filter(({ status }) => status === "running")
      .map((item) => ({ ...item, status: "error" as const }));
    this.tools.clear();
    return [...this.finishText(), ...stopped];
  }

  private say(type: SaidItem["type"], { messageId }: AcpUpdate, block: Block): ChatItem[] {
    const goesOn = this.open?.item.type === type && this.open.messageId === (messageId ?? undefined);
    const ended = goesOn ? [] : this.finishText();
    this.open ??= { item: { id: this.nextId(), type, text: "" }, messageId: messageId ?? undefined };
    const { item } = this.open;
    const image = item.type === "user" ? imageOf(block) : undefined;
    const more = image && item.type === "user" ? { images: [...(item.images ?? []), image] } : {};
    const grown = { ...item, text: item.text + (image ? "" : wordsOf(block)), ...more };
    this.open.item = grown;
    return [...ended, grown.type === "user" ? grown : { ...grown, streaming: true }];
  }

  private finishText(): ChatItem[] {
    const item = this.open?.item;
    this.open = undefined;
    return item && item.type !== "user" ? [{ ...item, streaming: false }] : [];
  }

  /** The agent gives the whole list each time. The user may have said something since the last one, so it is a new item. */
  private plan(entries: { content: string; status: string }[]): ChatItem {
    const todos = entries.map(({ content, status }) => ({ content, status }));
    return { id: this.nextId(), type: "tool", name: "TodoWrite", input: { todos }, status: "done" };
  }

  private tool(told: AcpTool): ChatItem {
    const tool = this.known(told);
    this.tools.set(tool.toolCallId, tool);
    return this.item(tool);
  }

  private item(tool: AcpTool): ToolItem {
    const result = resultOf(tool);
    const item: ToolItem = {
      ...{ id: `${this.prefix}:${tool.toolCallId}`, type: "tool", status: STATUS[tool.status ?? ""] ?? "running" },
      ...describeAcpTool(tool),
    };
    const images = imagesOf(tool);
    return { ...item, ...(result ? { result: short(result) } : {}), ...(images.length > 0 ? { images } : {}) };
  }

  private nextId(): string {
    this.count++;
    // An action has the number the agent gives it, which may be as short as these.
    return `${this.prefix}:said:${this.count}`;
  }
}
