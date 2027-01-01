import {
  type CanUseTool,
  type EffortLevel,
  type Options,
  type PermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  query,
  type SDKMessage,
  type SDKRateLimitInfo,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type {
  ChatInfo,
  ChatItem,
  ChatReport,
  LimitWindow,
  PermissionAnswer,
  SideAnswer,
  SideQuestion,
} from "@shared/types";
import type {
  AgentEvents,
  AgentStart,
  ChatAgent,
  ChatMessage,
  ChatOptions,
  ChatProvider,
  ToolServer,
} from "../../chat/agent";
import { askParts, tellLimits } from "../../chat/report";
import type { AgentProcess } from "../../env/run";
import { ClaudeBackground } from "./background";
import { defaultEfforts } from "./defaults";
import { loadClaude } from "./history";
import { ClaudeModels } from "./models";
import { type QueueKeeper, type SettingsReader, type SideAsker, spawnClaude } from "./process";
import { claudeCommand } from "./program";
import { ClaudeReader, QUESTION_TOOL, questionItem } from "./reader";
import { claudeReport } from "./report";
import { claudeSessions } from "./sessions";

type AskItem = Extract<ChatItem, { type: "permission" | "question" }>;

interface Waiting {
  item: AskItem;
  suggestions: PermissionUpdate[];
  resolve(result: PermissionResult): void;
}

/** Messages for the agent; the iteration ends when the inbox is closed. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private readonly messages: SDKUserMessage[] = [];
  private wake: (() => void) | undefined;
  private closed = false;

  push(message: SDKUserMessage): void {
    this.messages.push(message);
    this.wake?.();
  }

  close(): void {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    while (true) {
      const next = this.messages.shift();
      if (next) yield next;
      else if (this.closed) return;
      else
        await new Promise<void>((resolve) => {
          this.wake = resolve;
        });
    }
  }
}

const keptIn = (): Partial<Record<PermissionUpdate["destination"], string>> => ({
  userSettings: t().rights.everywhere,
  projectSettings: t().rights.projectForAll,
  localSettings: t().rights.project,
  session: t().rights.conversation,
});

function describeUpdate(update: PermissionUpdate): string | undefined {
  const kept = keptIn()[update.destination];
  if (!kept) return undefined;
  if (update.type === "addRules" && update.behavior === "allow") {
    const rules = update.rules.map(({ toolName, ruleContent }) =>
      ruleContent ? `${toolName}(${ruleContent})` : toolName,
    );
    return `${rules.join(", ")} — ${kept}`;
  }
  if (update.type === "addDirectories") return t().rights.folders(update.directories.join(", "), kept);
  if (update.type === "setMode" && update.mode === "acceptEdits") return t().rights.allEdits(kept);
  return undefined;
}

/** What the user is asked, and what "always" would change. */
export function describeAsk(
  tool: string,
  input: Record<string, unknown>,
  options: Omit<Parameters<CanUseTool>[2], "signal" | "requestId">,
): Pick<Waiting, "item" | "suggestions"> {
  const { toolUseID, decisionReason, blockedPath, suppressAlwaysAllowRule, suggestions = [] } = options;
  if (tool === QUESTION_TOOL) return { item: questionItem(toolUseID, input), suggestions: [] };
  const always = suppressAlwaysAllowRule ? undefined : describeAlways(suggestions);
  const outside = blockedPath && t().rights.outside(blockedPath);
  const reason = [decisionReason, outside].filter(Boolean).join("\n") || undefined;
  const item: AskItem = { id: `ask:${toolUseID}`, type: "permission", tool, input, reason, always };
  return { item, suggestions: always ? suggestions : [] };
}

/** What "always" would allow, in words. Nothing is offered that cannot be named. */
export function describeAlways(suggestions: PermissionUpdate[]): string | undefined {
  const parts = suggestions.map(describeUpdate);
  return parts.length > 0 && !parts.includes(undefined) ? parts.join("; ") : undefined;
}

/** Without it only models up to Opus 4.7 and Haiku 4.5 are offered `TaskCreate` and the like; older programs ignore it. */
const TASK_TOOLS = "CLAUDE_CODE_ENABLE_TODO_TOOLS";

/** The types of the library leave out this part of its first answer. The settings may name a mode that Claude Code does not take from them. */
interface ModeTold {
  current_permission_mode?: string;
}

function limitWindow(window: { utilization?: number; resetsAt?: number } | undefined): LimitWindow | undefined {
  if (window?.utilization === undefined) return undefined;
  return { usedPercent: window.utilization * 100, resetsAt: window.resetsAt ? window.resetsAt * 1000 : null };
}

/** `next`: Claude Code takes it between two actions of the answer; `later`: after the answer. */
function toMessage({ id, text, images }: ChatMessage, priority: "next" | "later"): SDKUserMessage {
  const pictures = images.map(({ mediaType, base64 }) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: mediaType, data: base64 },
  }));
  return {
    type: "user",
    uuid: id as SDKUserMessage["uuid"],
    parent_tool_use_id: null,
    priority,
    message: { role: "user", content: [...pictures, ...(text ? [{ type: "text" as const, text }] : [])] },
  };
}

interface Answered {
  item: AskItem;
  result: PermissionResult;
}

function answerQuestion(item: Extract<AskItem, { type: "question" }>, answer: PermissionAnswer): Answered {
  if (answer.kind !== "answers") {
    const result = { behavior: "deny" as const, message: "The user has not answered the question." };
    return { item: { ...item, answers: {} }, result };
  }
  const { answers } = answer;
  const updatedInput = { questions: item.questions, answers };
  return { item: { ...item, answers }, result: { behavior: "allow", updatedInput } };
}

function answerPermission(
  item: Extract<AskItem, { type: "permission" }>,
  answer: PermissionAnswer,
  suggestions: PermissionUpdate[],
): Answered {
  if (answer.kind === "always") {
    const result = { behavior: "allow" as const, updatedInput: item.input, updatedPermissions: suggestions };
    return { item: { ...item, answer: "always" }, result };
  }
  if (answer.kind === "allow") {
    return { item: { ...item, answer: "allowed" }, result: { behavior: "allow", updatedInput: item.input } };
  }
  const comment = answer.kind === "deny" ? answer.message?.trim() : undefined;
  const message = comment || "The user has refused this action.";
  return { item: { ...item, answer: "denied" }, result: { behavior: "deny", message } };
}

/** The app itself asks about sites, and what is shown in the chat is closed off: the tools need no other permission. */
function serverOptions(servers: ToolServer[] = []): Pick<Options, "mcpServers" | "allowedTools"> {
  if (servers.length === 0) return {};
  const own = servers.map((one) => [one.name, { type: "sdk" as const, name: one.name, instance: one.server() }]);
  return { mcpServers: Object.fromEntries(own), allowedTools: servers.map(({ name }) => `mcp__${name}`) };
}

class ClaudeAgent implements ChatAgent {
  private readonly inbox = new Inbox();
  private readonly reader = new ClaudeReader();
  private readonly background = new ClaudeBackground();
  private readonly waiting = new Map<string, Waiting>();
  private readonly query: Query;
  private sessionId: string;
  private errors = "";
  /** Older programs tell it only with the first turn. */
  private version: string | undefined;
  private models = new ClaudeModels();
  /** The entry the user or the settings have chosen, as long as it is in force. */
  private chosen: string | undefined;
  private closing = false;
  private interrupted = false;
  /** What the agent does apart from its open questions. */
  private turn: "working" | "idle" = "idle";

  constructor(
    start: AgentStart,
    private readonly events: AgentEvents,
  ) {
    this.sessionId = start.sessionId;
    this.chosen = start.options.model;
    this.query = query({ prompt: this.inbox, options: this.options(start) });
    void this.listen();
    this.query.initializationResult().then(
      (told) => {
        const { models, commands, claude_code_version } = told;
        const { current_permission_mode: permissionMode } = told as ModeTold;
        this.models = new ClaudeModels(models);
        this.version ??= claude_code_version;
        events.info({
          models: this.models.list,
          commands: commands.map(({ name, description }) => ({ name, description })),
          ...(permissionMode ? { permissionMode } : {}),
        });
        this.readSettings(true);
        if (start.resume) this.readContext();
        this.markDefaults(start);
      },
      // The loop over the messages reports the reason.
      () => undefined,
    );
  }

  send(message: ChatMessage, joins = false): void {
    // A turn that has been stopped may still be ending.
    if (this.turn === "idle") this.interrupted = false;
    this.turn = "working";
    this.inbox.push(toMessage(message, joins ? "next" : "later"));
  }

  /** What it has begun with stays there, and in older programs everything does. */
  async takeBack(ids: string[]): Promise<string[]> {
    const query = this.query as QueueKeeper;
    const isBack = await Promise.all(ids.map((id) => query.cancelAsyncMessage?.(id).catch(() => false)));
    return ids.filter((_id, index) => isBack[index]);
  }

  async interrupt(): Promise<void> {
    this.interrupted = true;
    await this.query.interrupt();
  }

  async stopWork(id: string): Promise<void> {
    await this.query.stopTask(id);
  }

  answer(itemId: string, answer: PermissionAnswer): ChatItem | undefined {
    const waiting = this.waiting.get(itemId);
    if (!waiting) return undefined;
    this.settle(itemId);
    const { item, result } =
      waiting.item.type === "question"
        ? answerQuestion(waiting.item, answer)
        : answerPermission(waiting.item, answer, waiting.suggestions);
    if (item.type === "question") this.reader.answered(item);
    waiting.resolve(result);
    return item;
  }

  async configure(options: ChatOptions): Promise<ChatOptions> {
    const { model, effort, permissionMode } = options;
    if (model !== undefined) {
      await this.query.setModel(model);
      this.chosen = model;
    }
    if (effort !== undefined) await this.query.applyFlagSettings({ effortLevel: effort as EffortLevel });
    // Another model may work with another effort.
    if (model !== undefined || effort !== undefined) this.readSettings();
    if (permissionMode === undefined) return options;
    const answer = await this.query.setPermissionMode(permissionMode as PermissionMode);
    return { ...options, permissionMode: answer?.mode ?? permissionMode };
  }

  async report(): Promise<ChatReport> {
    const { query } = this;
    const { told, problems } = await askParts({
      usage: async () => query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      account: async () => query.accountInfo(),
      servers: async () => query.mcpServerStatus(),
    });
    const report = { version: this.version, ...claudeReport(told), problems };
    tellLimits(this.events, report);
    return report;
  }

  async aside({ question, history }: SideQuestion, signal: AbortSignal): Promise<SideAnswer> {
    const before = history.map(({ question, answer }) => ({ question, response: answer }));
    const told = await (this.query as SideAsker).askSideQuestion?.(question, { history: before, signal });
    if (!told?.response || told.synthetic) throw new Error(told?.response || t().agents.noSideAnswer);
    return { text: told.response, ...(told.unfinished ? { unfinished: true } : {}) };
  }

  close(): void {
    this.closing = true;
    this.inbox.close();
    this.query.close();
  }

  private options(start: AgentStart): Options {
    const { env, path, profile, sessionId, resume, copy, options, started, servers } = start;
    const vars = start.tasks ? { ...start.vars, [TASK_TOOLS]: "1" } : start.vars;
    return {
      cwd: path,
      pathToClaudeCodeExecutable: claudeCommand(env),
      spawnClaudeCodeProcess: spawnClaude({ env, profile, vars }, (child) => {
        this.watch(child);
        started(child);
      }),
      // The same prompt, rules, skills and servers as in the terminal.
      systemPrompt: { type: "preset", preset: "claude_code" },
      settings: { showThinkingSummaries: true },
      settingsDelivery: "argv",
      includePartialMessages: true,
      // Tells when the agent takes a message that was sent while it worked.
      extraArgs: { "replay-user-messages": null },
      allowDangerouslySkipPermissions: true,
      canUseTool: this.ask,
      ...serverOptions(servers),
      ...(resume ? { resume: sessionId } : { sessionId }),
      ...(copy ? { forkSession: true, persistSession: false } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.effort ? { effort: options.effort as EffortLevel } : {}),
      ...(options.permissionMode ? { permissionMode: options.permissionMode as PermissionMode } : {}),
    };
  }

  private watch(child: AgentProcess): void {
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      this.errors = (this.errors + text).slice(-2000);
    });
  }

  private async listen(): Promise<void> {
    let problem: string | undefined;
    try {
      for await (const message of this.query) this.receive(message);
    } catch (error) {
      problem = this.errors.trim() || (error as Error).message;
    }
    for (const item of this.reader.finish()) this.events.item(item);
    for (const id of [...this.waiting.keys()]) this.refuse(id);
    this.events.ended(this.closing ? undefined : (problem ?? t().agents.ended("Claude Code")));
  }

  private receive(message: SDKMessage): void {
    for (const item of this.reader.read(message)) this.events.item(item);
    const background = this.background.read(message);
    if (background) this.events.info({ background });
    if (message.type === "conversation_reset") {
      // The new number comes with the messages that follow.
      this.events.reset();
      return;
    }
    // The agent may go on under another number, for example after a copy of the conversation.
    if ("session_id" in message && message.session_id && message.session_id !== this.sessionId) {
      this.sessionId = message.session_id;
      this.events.info({ sessionId: this.sessionId });
    }
    if (message.type === "system") this.readSystem(message);
    if (message.type === "rate_limit_event") this.readLimits(message.rate_limit_info);
    if (message.type === "user" && "isReplay" in message && message.uuid) this.events.taken(message.uuid);
    if (message.type === "result") this.finishTurn(message);
  }

  private readSystem(message: Extract<SDKMessage, { type: "system" }>): void {
    if (message.subtype === "init") {
      const { permissionMode, model } = message;
      this.version ??= message.claude_code_version;
      this.tellTurn("working", { permissionMode, ...this.modelTold(model) });
    }
    if (message.subtype === "status") {
      const { permissionMode, status } = message;
      if (permissionMode) this.events.info({ permissionMode });
      if (status) this.tellTurn("working");
    }
  }

  private readLimits(info: SDKRateLimitInfo): void {
    const { unifiedWindows } = info as {
      unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }>;
    };
    const fiveHour = limitWindow(unifiedWindows?.five_hour);
    const weekly = limitWindow(unifiedWindows?.seven_day);
    if (fiveHour || weekly) this.events.limits({ fiveHour, weekly });
  }

  private finishTurn(message: Extract<SDKMessage, { type: "result" }>): void {
    const stopped = this.interrupted;
    this.interrupted = false;
    if (stopped) this.events.item({ id: message.uuid, type: "notice", level: "info", text: t().conversation.stopped });
    else if (message.subtype !== "success") {
      const text = message.errors.join("\n") || t().conversation.interrupted;
      this.events.item({ id: message.uuid, type: "notice", level: "error", text });
    }
    this.tellTurn("idle");
    this.readContext();
    // The message may have been `/effort`.
    this.readSettings();
  }

  /** Without an answer the list only has no marks. */
  private markDefaults(start: AgentStart): void {
    defaultEfforts(start).then(
      (efforts) => {
        this.models = this.models.withDefaults(efforts);
        this.events.info({ models: this.models.list });
      },
      () => undefined,
    );
  }

  private modelTold(name: string): Partial<ChatInfo> {
    const model = this.models.idOf(name, this.chosen);
    if (model !== this.chosen) this.chosen = undefined;
    const models = this.models.including(model);
    if (models === this.models) return { model };
    this.models = models;
    return { model, models: models.list };
  }

  /** What is in force without a choice of the user as well. A failure only leaves the last words in place. */
  private readSettings(isFirst = false): void {
    const told = (this.query as SettingsReader).getSettings?.();
    told?.then(
      ({ applied, effective }) => {
        // Later the conversation may have another model than the settings.
        if (isFirst) this.chosen ??= effective?.model;
        const { model, effort } = applied ?? {};
        this.events.info({
          ...(model ? this.modelTold(model) : {}),
          ...(applied ? { effort: effort ?? undefined } : {}),
        });
      },
      () => undefined,
    );
  }

  /** The number of `/context` and of the status line: of the window after which Claude Code compacts. A failure leaves the last one. */
  private readContext(): void {
    this.query.getContextUsage({ detail: "summary" }).then(
      ({ percentage }) => this.events.info({ contextPercent: Math.min(100, percentage) }),
      () => undefined,
    );
  }

  private readonly ask: CanUseTool = (tool, input, options) => {
    const { item, suggestions } = describeAsk(tool, input, options);
    return new Promise((resolve) => {
      this.waiting.set(item.id, { item, suggestions, resolve });
      options.signal.addEventListener("abort", () => this.refuse(item.id), { once: true });
      this.events.item(item);
      this.tellTurn(this.turn);
    });
  };

  /** Nobody can answer the question any more. */
  private refuse(id: string): void {
    const item = this.answer(id, { kind: "deny" });
    if (item) this.events.item(item);
  }

  private settle(itemId: string): void {
    this.waiting.delete(itemId);
    if (this.waiting.size === 0) this.tellTurn(this.turn);
  }

  /** As long as a question is open, the agent waits for the user, also if other parts of it go on. */
  private tellTurn(turn: "working" | "idle", more: Partial<ChatInfo> = {}): void {
    this.turn = turn;
    this.events.info({ ...more, status: this.waiting.size > 0 ? "attention" : turn });
  }
}

export const claude: ChatProvider = {
  name: aboutAgent("claude").name,
  modes: [...aboutAgent("claude").modes],
  start: (start, events) => new ClaudeAgent(start, events),
  sessions: claudeSessions,
  load: loadClaude,
};
