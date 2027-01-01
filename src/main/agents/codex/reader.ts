import { t } from "@shared/texts";
import type { ChatImage, ChatItem } from "@shared/types";
import type { Params } from "../rpc";

type ToolItem = Extract<ChatItem, { type: "tool" }>;
type TextItem = Extract<ChatItem, { type: "text" | "thinking" }>;
type UserItem = Extract<ChatItem, { type: "user" }>;

const MAX_RESULT = 100_000;

/** Names of the actions of Codex; the window describes them, see `renderer/chat/tools.ts`. */
export const COMMAND = "CodexCommand";
export const EDIT = "CodexEdit";
export const PLAN = "CodexPlan";
const PICTURE = "CodexPicture";

interface Input {
  type: string;
  text?: string;
  url?: string;
  path?: string;
  name?: string;
}

interface Content {
  type?: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

/** The fields this app uses of the many kinds of items of a Codex conversation. */
export interface CodexItem {
  id: string;
  type: string;
  /** Unix milliseconds; old conversations do not have it. */
  startedAtMs?: number | null;
  clientId?: string | null;
  content?: (Input | string)[];
  text?: string;
  summary?: string[];
  status?: string;
  command?: string;
  cwd?: string;
  aggregatedOutput?: string | null;
  changes?: { path: string; kind: { type: string; move_path?: string | null }; diff: string }[];
  server?: string;
  tool?: string;
  arguments?: unknown;
  /** What a tool of a server has given back, or the data of a picture Codex has made. */
  result?: { content?: Content[] } | string | null;
  error?: { message?: string } | null;
  query?: string;
  path?: string;
  revisedPrompt?: string | null;
  prompt?: string | null;
  /** The conversations of the subagents an action is about. */
  receiverThreadIds?: string[];
}

export interface CodexTurn {
  id: string;
  status: string;
  items: CodexItem[];
  /** Unix seconds, if it was written down. */
  startedAt?: number | null;
  completedAt?: number | null;
  error?: { message: string; codexErrorInfo?: unknown } | null;
}

const short = (text: string) =>
  text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n${t().conversation.onlyStart}` : text;

const IMAGE = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.*)$/s;

function imageOf({ type, url = "" }: Input): ChatImage | undefined {
  const match = type === "image" ? url.match(IMAGE) : null;
  return match ? { mediaType: match[1] as ChatImage["mediaType"], base64: match[2] } : undefined;
}

function userItem({ id, clientId, content = [] }: CodexItem): UserItem {
  const parts = content.filter((part) => typeof part !== "string");
  const images = parts.map(imageOf).filter((image) => image !== undefined);
  const text = parts
    .map((part) =>
      part.type === "text" ? part.text : part.type === "localImage" ? t().conversation.imageAt(part.path ?? "") : "",
    )
    .filter(Boolean)
    .join("\n");
  return { id: clientId ?? id, type: "user", text, ...(images.length > 0 ? { images } : {}) };
}

function statusOf(status: string | undefined): ToolItem["status"] {
  if (status === "inProgress") return "running";
  return status === undefined || status === "completed" ? "done" : "error";
}

const contentOf = ({ result }: CodexItem): Content[] =>
  typeof result === "object" && Array.isArray(result?.content) ? result.content : [];

const pictureOf = ({ type, data = "", mimeType = "" }: Content) =>
  imageOf({ type: type ?? "", url: `data:${mimeType};base64,${data}` });

function mcpResult(item: CodexItem): string | undefined {
  if (item.error?.message) return item.error.message;
  const word = (one: Content) => (one.type === "image" && !pictureOf(one) ? t().conversation.image : "");
  const parts = contentOf(item).map((one) => one.text ?? word(one));
  return parts.filter(Boolean).join("\n") || undefined;
}

const some = (images: (ChatImage | undefined)[]): Pick<ToolItem, "images"> => {
  const found = images.filter((image) => image !== undefined);
  return found.length > 0 ? { images: found } : {};
};

const asInput = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : { value };

type Describe = (item: CodexItem) => Pick<ToolItem, "name" | "input" | "images"> & { result?: string };

const TOOLS: Record<string, Describe> = {
  commandExecution: ({ command = "", cwd, aggregatedOutput }) => ({
    name: COMMAND,
    input: { command, cwd },
    result: aggregatedOutput || undefined,
  }),
  fileChange: ({ changes = [] }) => ({ name: EDIT, input: { changes } }),
  mcpToolCall: (item) => ({
    name: `mcp__${item.server}__${item.tool}`,
    input: asInput(item.arguments ?? {}),
    result: mcpResult(item),
    ...some(contentOf(item).map(pictureOf)),
  }),
  webSearch: ({ query = "" }) => ({ name: "WebSearch", input: { query } }),
  imageView: ({ path = "" }) => ({ name: "Read", input: { file_path: path } }),
  imageGeneration: ({ revisedPrompt, result }) => ({
    name: PICTURE,
    input: { description: revisedPrompt ?? "" },
    ...some([typeof result === "string" && result ? { mediaType: "image/png", base64: result } : undefined]),
  }),
  collabAgentToolCall: ({ prompt, tool }) => ({ name: "Task", input: { description: prompt || tool || "" } }),
};

const inMs = (seconds: number | null | undefined) => (seconds ? seconds * 1000 : undefined);

const withTime = (item: ChatItem | undefined, at: number | undefined): ChatItem[] =>
  item ? [at === undefined ? item : { ...item, at }] : [];

/** Turns what Codex tells about a conversation into items of the chat. */
export class CodexReader {
  /** Items that are not complete yet. */
  private readonly open = new Map<string, ToolItem | TextItem>();
  private plans = 0;

  /** All items of a conversation that has been saved. */
  history(turns: CodexTurn[]): ChatItem[] {
    return turns.flatMap((turn) => [
      ...turn.items.flatMap((item) => withTime(this.item(item), item.startedAtMs ?? inMs(turn.startedAt))),
      ...this.finish(turn).flatMap((item) => withTime(item, inMs(turn.completedAt))),
    ]);
  }

  /** An item that has begun, or its last state. */
  item(item: CodexItem, streaming = false): ChatItem | undefined {
    const { id, type } = item;
    if (type === "userMessage") return userItem(item);
    if (type === "contextCompaction") return { id, type: "notice", level: "info", text: t().conversation.compacted };
    if (type === "agentMessage" || type === "plan") return this.text(id, "text", item.text ?? "", streaming);
    if (type === "reasoning") return this.text(id, "thinking", (item.summary ?? []).join("\n\n"), streaming);
    const describe = Object.hasOwn(TOOLS, type) ? TOOLS[type] : undefined;
    if (!describe) return undefined;
    const { result, ...rest } = describe(item);
    const known = this.open.get(id);
    const printed = result ?? (known?.type === "tool" ? known.result : undefined);
    const tool: ToolItem = { id, type: "tool", status: statusOf(item.status), ...rest };
    if (printed) tool.result = short(printed);
    if (tool.status === "running") this.open.set(id, tool);
    else this.open.delete(id);
    return tool;
  }

  /**
   * The steps Codex has set itself, each time all of them. Its saved conversations do not hold them. Every change is an
   * item of its own: the user may have said something since the last one.
   */
  plan({ turnId, plan }: Params): ToolItem {
    return { id: `plan:${turnId}:${++this.plans}`, type: "tool", name: PLAN, input: { plan }, status: "done" };
  }

  /** The changes of an edit that is waiting for a permission. */
  input(itemId: string): Record<string, unknown> | undefined {
    const item = this.open.get(itemId);
    return item?.type === "tool" ? item.input : undefined;
  }

  /** A few more letters of an answer or of the output of a command. */
  grow(method: string, { itemId, delta }: Params): ChatItem | undefined {
    if (typeof itemId !== "string" || typeof delta !== "string") return undefined;
    if (method === "item/agentMessage/delta" || method === "item/plan/delta") return this.more(itemId, "text", delta);
    if (method === "item/reasoning/summaryTextDelta") return this.more(itemId, "thinking", delta);
    const tool = this.open.get(itemId);
    if (method !== "item/commandExecution/outputDelta" || tool?.type !== "tool") return undefined;
    const before = tool.result ?? "";
    if (before.length >= MAX_RESULT) return undefined;
    const grown = { ...tool, result: short(before + delta) };
    this.open.set(itemId, grown);
    return grown;
  }

  /** The next part of the summary of thoughts begins a new paragraph. */
  part({ itemId, summaryIndex }: Params): void {
    if (typeof itemId === "string" && summaryIndex !== 0) this.more(itemId, "thinking", "\n\n");
  }

  /**
   * What has not been completed never will be; then why the turn has ended. If Codex `goesOn`, its commands stay open:
   * it may not have waited for them.
   */
  finish(
    { id, status, error }: Omit<CodexTurn, "items">,
    { resetsAt = null, goesOn = false }: { resetsAt?: number | null; goesOn?: boolean } = {},
  ): ChatItem[] {
    const ended = [...this.open.values()].filter(({ id }) => !goesOn || !this.commands().includes(id));
    // A text without a letter has not been shown yet.
    const begun = ended.filter((item) => item.type === "tool" || item.text);
    const stopped = begun.map(
      (item): ChatItem => (item.type === "tool" ? { ...item, status: "error" } : { ...item, streaming: false }),
    );
    for (const item of ended) this.open.delete(item.id);
    const noticeId = `${id}:end`;
    if (status === "interrupted")
      stopped.push({ id: noticeId, type: "notice", level: "info", text: t().conversation.stopped });
    if (status !== "failed") return stopped;
    if (error?.codexErrorInfo === "usageLimitExceeded") stopped.push({ id: noticeId, type: "limit", resetsAt });
    else
      stopped.push({
        id: noticeId,
        type: "notice",
        level: "error",
        text: error?.message || t().conversation.interrupted,
        ...(error?.codexErrorInfo === "unauthorized" ? { needs: "login" } : {}),
      });
    return stopped;
  }

  /** Commands that have not ended yet. */
  commands(): string[] {
    return [...this.open.values()].flatMap((item) => (item.type === "tool" && item.name === COMMAND ? item.id : []));
  }

  /** Items of which nobody will tell the end. */
  fail(ids: string[]): ChatItem[] {
    return ids.flatMap((id) => {
      const item = this.open.get(id);
      this.open.delete(id);
      return item?.type === "tool" ? { ...item, status: "error" } : [];
    });
  }

  private text(id: string, type: TextItem["type"], text: string, streaming: boolean): TextItem | undefined {
    const item: TextItem = { id, type, text, ...(streaming ? { streaming } : {}) };
    if (streaming) this.open.set(id, item);
    else this.open.delete(id);
    return text ? item : undefined;
  }

  private more(id: string, type: TextItem["type"], delta: string): TextItem {
    const before = this.open.get(id);
    const item: TextItem = { id, type, text: (before?.type === type ? before.text : "") + delta, streaming: true };
    this.open.set(id, item);
    return item;
  }
}
