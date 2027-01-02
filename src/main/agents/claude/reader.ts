import type { SDKMessage, SDKPartialAssistantMessage } from "@anthropic-ai/claude-agent-sdk";
import { t } from "@shared/texts";
import type { ChatImage, ChatItem, ChatQuestion } from "@shared/types";
import { commandIn } from "./archive";
import { isNote } from "./notes";

type ToolItem = Extract<ChatItem, { type: "tool" }>;
type QuestionItem = Extract<ChatItem, { type: "question" }>;
type TextItem = Extract<ChatItem, { type: "text" | "thinking" }>;
type Of<T extends SDKMessage["type"]> = Extract<SDKMessage, { type: T }>;

const MAX_RESULT = 100_000;
export const QUESTION_TOOL = "AskUserQuestion";

interface Block {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  source?: { type: string; media_type?: string; data?: string };
}

function blocksOf(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
}

const PICTURES: string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const isPicture = ({ type, source }: Block) =>
  type === "image" && source?.type === "base64" && !!source.data && PICTURES.includes(source.media_type ?? "");

/** What a tool has answered, as text. The pictures stand beside it, and a word for those that cannot be shown. */
function textOf(content: unknown): string {
  const word = (block: Block) => (block.type === "image" && !isPicture(block) ? t().conversation.image : "");
  const parts = blocksOf(content).map((block) => block.text ?? word(block));
  const text = parts.filter(Boolean).join("\n");
  return text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n${t().conversation.onlyStart}` : text;
}

export function questionItem(id: string, input: Record<string, unknown>): QuestionItem {
  return { id, type: "question", questions: (input.questions ?? []) as ChatQuestion[] };
}

/** Claude Code tells the answers as `"question"="answer", "question"="answer"`, and either may hold quotation marks. */
function readAnswers(questions: ChatQuestion[], text: string): Record<string, string> {
  const marks = questions
    .map(({ question }) => ({ question, mark: `"${question}"="` }))
    .map(({ question, mark }) => ({ question, start: text.indexOf(mark), end: text.indexOf(mark) + mark.length }))
    .filter(({ start }) => start >= 0)
    .sort((a, b) => a.start - b.start);
  return Object.fromEntries(
    marks.map(({ question, end }, index) => {
      const part = text.slice(end, marks[index + 1]?.start);
      return [question, part.slice(0, Math.max(0, part.lastIndexOf('"')))];
    }),
  );
}

function imagesOf(blocks: Block[]): ChatImage[] {
  return blocks
    .filter(isPicture)
    .map(({ source }) => ({ mediaType: source?.media_type as ChatImage["mediaType"], base64: source?.data ?? "" }));
}

/** Text typed by the user, or a note for the lines Claude Code itself adds to a conversation. */
function savedPrompt(id: string, text: string): ChatItem | undefined {
  const command = commandIn(text);
  if (command) return { id, type: "user", text: command };
  const output = text.match(/<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/)?.[1];
  if (output !== undefined) return output.trim() ? { id, type: "notice", level: "info", text: output } : undefined;
  if (/^\s*<(task-notification|system-reminder|local-command-caveat)>/.test(text)) return undefined;
  if (text.startsWith("[Request interrupted"))
    return { id, type: "notice", level: "info", text: t().conversation.stopped };
  return text.trim() ? { id, type: "user", text } : undefined;
}

/** Claude Code closes a question with it that a crash has left without an answer. It is a note for the model only. */
function isFiller({ model, content }: { model?: string; content: unknown }): boolean {
  return model === "<synthetic>" && textOf(blocksOf(content)).trim() === "No response requested.";
}

/** When a message was written; that of a running agent may not say it. */
function timeOf(message: SDKMessage): number | undefined {
  const { timestamp } = message as { timestamp?: unknown };
  return (typeof timestamp === "string" && Date.parse(timestamp)) || undefined;
}

/** Turns the messages of Claude Code into items of the chat. Every item returned replaces the one with its id. */
export class ClaudeReader {
  private readonly tools = new Map<string, ToolItem | QuestionItem>();
  /** Finished blocks of an answer: each of them comes as a message of its own. */
  private readonly finished = new Map<string, number>();
  /** Blocks with thoughts, also empty ones, by the ids of their items. */
  private readonly thoughts = new Set<string>();
  private answer = "";
  private streaming = new Map<string, TextItem>();
  private limitResetsAt: number | null = null;
  /** The card of this turn; the same limit may be reached again later. */
  private limitId: string | undefined;

  /** `saved` means that the message comes from the file of a conversation. */
  read(message: SDKMessage, saved = false): ChatItem[] {
    const at = timeOf(message);
    const items = this.itemsOf(message, saved);
    return at === undefined ? items : items.map((item) => this.timed(item, at));
  }

  /** An action has the time of its beginning, also when its result comes. */
  private timed(item: ChatItem, at: number): ChatItem {
    if (item.at !== undefined) return item;
    const timed = { ...item, at };
    if ((timed.type === "tool" || timed.type === "question") && this.tools.has(timed.id))
      this.tools.set(timed.id, timed);
    return timed;
  }

  private itemsOf(message: SDKMessage, saved: boolean): ChatItem[] {
    switch (message.type) {
      case "stream_event":
        return message.parent_tool_use_id ? [] : this.readPart(message.event);
      case "assistant":
        return this.readAnswer(message);
      case "user":
        return this.readUser(message, saved);
      case "result":
        return this.finish(true);
      case "rate_limit_event":
        return this.readLimit(message);
      case "system":
        return this.readSystem(message);
      default:
        return [];
    }
  }

  /** What has not been completed never will be, unless the agent `goesOn`: then subagents may still work. */
  finish(goesOn = false): ChatItem[] {
    this.limitId = undefined;
    const texts = [...this.streaming.values()].map((item): ChatItem => ({ ...item, streaming: false }));
    this.streaming.clear();
    return [...texts, ...this.fail((tool) => !goesOn || !this.isApart(tool))];
  }

  /** Ends those open actions and questions that nobody will complete any more. */
  private fail(isOver: (tool: ToolItem | QuestionItem) => boolean): ChatItem[] {
    const stopped: ChatItem[] = [];
    for (const [id, tool] of this.tools) {
      const open = tool.type === "tool" ? tool.status === "running" : !tool.answers;
      if (!open || !isOver(tool)) continue;
      const item: ToolItem | QuestionItem =
        tool.type === "tool" ? { ...tool, status: "error" } : { ...tool, answers: {} };
      this.tools.set(id, item);
      stopped.push(item);
    }
    return stopped;
  }

  /** An action of a subagent the answer has not waited for. */
  private isApart(tool: ToolItem | QuestionItem): boolean {
    const parent = tool.type === "tool" ? this.tools.get(tool.parentId ?? "") : undefined;
    return parent?.type === "tool" && (parent.status === "done" || this.isApart(parent));
  }

  /** The answers the user has given; the agent repeats them only as a text. */
  answered(item: QuestionItem): void {
    const known = this.tools.get(item.id);
    if (known) this.tools.set(item.id, { ...item, at: item.at ?? known.at });
  }

  private readPart(event: SDKPartialAssistantMessage["event"]): ChatItem[] {
    if (event.type === "message_start") this.answer = event.message.id;
    if (event.type === "content_block_start") this.noteThought(event.content_block.type, this.answer, event.index);
    if (event.type !== "content_block_delta") return [];
    const { delta } = event;
    const id = `${this.answer}:${event.index}`;
    if (delta.type === "text_delta") return [this.grow(id, () => "text", delta.text)];
    if (delta.type !== "thinking_delta" || !delta.thinking) return [];
    return [this.grow(id, (text) => this.typeOfThought(text, this.answer, event.index), delta.thinking)];
  }

  private grow(id: string, typeOf: (text: string) => TextItem["type"], more: string): TextItem {
    const text = (this.streaming.get(id)?.text ?? "") + more;
    const item: TextItem = { id, type: typeOf(text), text, streaming: true };
    this.streaming.set(id, item);
    return item;
  }

  private noteThought(type: string, answer: string, index: number): void {
    if (type === "thinking" || type === "redacted_thinking") this.thoughts.add(`${answer}:${index}`);
  }

  private typeOfThought(text: string, answer: string, index: number): TextItem["type"] {
    return isNote(text, this.thoughts.has(`${answer}:${index - 1}`)) ? "text" : "thinking";
  }

  private readAnswer(message: Of<"assistant">): ChatItem[] {
    const parentId = message.parent_tool_use_id ?? undefined;
    if (isFiller(message.message)) return [];
    const { id, content } = message.message;
    const items = blocksOf(content).flatMap((block): ChatItem[] => {
      const index = this.finished.get(id) ?? 0;
      this.finished.set(id, index + 1);
      this.streaming.delete(`${id}:${index}`);
      this.noteThought(block.type, id, index);
      if (block.type === "tool_use") return [this.startTool(block, parentId)];
      const isThought = block.type === "thinking";
      const text = isThought ? block.thinking : block.text;
      if (parentId || !text?.trim()) return [];
      return [{ id: `${id}:${index}`, type: isThought ? this.typeOfThought(text, id, index) : "text", text }];
    });
    if (message.error === "rate_limit") items.push(this.limitItem(message.uuid));
    // What did not fit into the answer is a part of it all the same.
    if (!message.error || message.error === "max_output_tokens") return items;
    const needs = message.error === "authentication_failed" ? { needs: "login" as const } : {};
    // The words come from the program and not from the model.
    return items.map((item) =>
      item.type === "text" ? { id: item.id, type: "notice", level: "error", text: item.text, ...needs } : item,
    );
  }

  private startTool(block: Block, parentId: string | undefined): ChatItem {
    const id = block.id ?? "";
    const input = (block.input ?? {}) as Record<string, unknown>;
    const name = block.name ?? "";
    const item: ToolItem | QuestionItem =
      name === QUESTION_TOOL ? questionItem(id, input) : { id, type: "tool", name, input, status: "running", parentId };
    this.tools.set(id, item);
    return item;
  }

  private readUser(message: Of<"user">, saved: boolean): ChatItem[] {
    const blocks = blocksOf(message.message.content);
    const results = blocks.filter(({ type }) => type === "tool_result").flatMap((block) => this.endTool(block));
    if (results.length > 0 || message.parent_tool_use_id) return results;
    const id = message.uuid ?? "";
    const text = textOf(blocks.filter(({ type }) => type === "text"));
    if (!saved || message.isSynthetic) return [];
    const images = imagesOf(blocks);
    const item = savedPrompt(id, text) ?? (images.length > 0 && !text.trim() ? { id, type: "user", text } : undefined);
    if (!item) return [];
    // The file of a conversation does not say where a turn ends, but the next one begins with a question.
    this.limitId = undefined;
    return [item.type === "user" && images.length > 0 ? { ...item, images } : item];
  }

  private endTool(block: Block): ChatItem[] {
    const tool = this.tools.get(block.tool_use_id ?? "");
    if (!tool) return [];
    const result = textOf(block.content);
    const images = imagesOf(blocksOf(block.content));
    const item: ToolItem | QuestionItem =
      tool.type === "tool"
        ? { ...tool, status: block.is_error ? "error" : "done", result, ...(images.length > 0 ? { images } : {}) }
        : { ...tool, answers: tool.answers ?? readAnswers(tool.questions, result) };
    this.tools.set(item.id, item);
    return [item];
  }

  private readLimit({ rate_limit_info: info, uuid }: Of<"rate_limit_event">): ChatItem[] {
    if (info.resetsAt) this.limitResetsAt = info.resetsAt * 1000;
    return info.status === "rejected" && !info.isUsingOverage ? [this.limitItem(uuid)] : [];
  }

  private limitItem(messageId: string): ChatItem {
    this.limitId ??= `limit:${messageId}`;
    return { id: this.limitId, type: "limit", resetsAt: this.limitResetsAt };
  }

  private readSystem(message: Of<"system">): ChatItem[] {
    const note = (text: string): ChatItem[] => [{ id: message.uuid, type: "notice", level: "info", text }];
    if (message.subtype === "local_command_output") return note(message.content);
    if (message.subtype === "compact_boundary") return note(t().conversation.compacted);
    if (message.subtype === "task_notification" && message.tool_use_id) {
      // A subagent in the background has ended, perhaps in the middle of an action.
      const agent = message.tool_use_id;
      return this.fail((tool) => tool.type === "tool" && tool.parentId === agent);
    }
    return [];
  }
}
