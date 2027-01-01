import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { ChatItem, ChatModel, ChatReport, PermissionAnswer, SideAnswer, SideQuestion } from "@shared/types";
import type { AgentEvents, AgentStart, ChatAgent, ChatMessage, ChatOptions, ChatProvider } from "../../chat/agent";
import { askParts, tellLimits } from "../../chat/report";
import type { Params } from "../rpc";
import { CodexAside } from "./aside";
import { ALLOWED, answered, type CodexAsk, isFree, readAsk, refusal } from "./asks";
import { CodexBackground } from "./background";
import { Joining } from "./joining";
import { codexContext, codexLimits } from "./limits";
import { type CodexItem, CodexReader, type CodexTurn } from "./reader";
import { type CodexAccount, type CodexParts, type CodexRateLimits, type CodexTokens, codexReport } from "./report";
import { modeOf, type Opened, RIGHTS, type Rights, readRights, rightsOf } from "./rights";
import { CodexServer, isInArchive, newestOf, readThread } from "./server";
import { askArchivedToo, codexSessions } from "./sessions";

/** Without it Codex offers its model no list of steps. A version that does not know the key ignores it. */
const PLAN_TOOL = "tools.update_plan.enabled=true";

interface Skill {
  name: string;
  description: string;
  path: string;
  enabled: boolean;
}

interface Model {
  model: string;
  displayName: string;
  description: string;
  hidden: boolean;
  supportedReasoningEfforts: { reasoningEffort: string }[];
  defaultReasoningEffort?: string;
  isDefault?: boolean;
}

interface Turn {
  threadId: unknown;
  turnId: unknown;
}

interface Waiting {
  ask: CodexAsk;
  requestId: string | number;
  /** Where it was asked: a subagent has a conversation of its own. */
  from: Turn;
  resolve(result: unknown): void;
}

function chatModel({ model, displayName, description, supportedReasoningEfforts, ...usual }: Model): ChatModel {
  return {
    isDefault: usual.isDefault,
    defaultEffort: usual.defaultReasoningEffort,
    id: model,
    name: displayName,
    description,
    efforts: supportedReasoningEfforts.map((e) => e.reasoningEffort),
  };
}

interface QueuedMessage extends ChatMessage {
  /** It does not have to wait for the end of the turn. */
  joins: boolean;
}

class CodexAgent implements ChatAgent {
  private readonly reader = new CodexReader();
  /** What subagents do: they ask for permissions too, and an edit has to be shown with its changes. */
  private readonly others = new CodexReader();
  private readonly background: CodexBackground;
  private readonly side: CodexAside;
  private readonly waiting = new Map<string, Waiting>();
  private readonly queue: QueuedMessage[] = [];
  private readonly joining = new Joining();
  private server: CodexServer | undefined;
  /** Settled when the conversation is there, or when it is clear that it will not be. */
  private readonly opened: Promise<void>;
  private settleOpening: () => void = () => undefined;
  private threadId = "";
  private tokens: CodexTokens | undefined;
  /** The turn that has begun. */
  private turnId: string | undefined;
  /** A turn goes on, or it has been asked for. */
  private busy = true;
  /** The user has stopped a turn that has not begun yet. */
  private stopping = false;
  /** What the settings of Codex itself allow. */
  private usual: Rights | undefined;
  private options: ChatOptions;
  private skills: Skill[] = [];
  private models: Model[] = [];
  /** The model and the effort of the conversation without a choice of the user. */
  private own: { model?: string; effort?: string } = {};
  private resetsAt: number | null = null;
  private closing = false;
  private problem: Error | undefined;

  constructor(
    private readonly start: AgentStart,
    private readonly events: AgentEvents,
  ) {
    this.options = { ...start.options };
    const request = <T>(method: string, params: Params) => this.request<T>(method, params);
    this.background = new CodexBackground(this.reader, request, events);
    this.side = new CodexAside(request);
    this.opened = new Promise((resolve) => (this.settleOpening = resolve));
    this.open().catch((error: Error) => {
      this.problem = error;
      if (this.server) this.server.close();
      else this.ended("");
    });
  }

  async takeBack(ids: string[]): Promise<string[]> {
    const mine = this.queue.map(({ id }) => id).filter((id) => ids.includes(id));
    // One that the turn may have is given back only when the turn has ended without it.
    this.drop(mine.filter((id) => !this.joining.has(id)));
    const taken = await Promise.all(mine.map((id) => this.joining.isTaken(id)));
    return mine.filter((_id, place) => !taken[place]);
  }

  private drop(ids: string[]): void {
    this.queue.splice(0, this.queue.length, ...this.queue.filter(({ id }) => !ids.includes(id)));
  }

  send(message: ChatMessage, joins = false): void {
    this.queue.push({ ...message, joins });
    if (this.turnId) this.joinAll(this.turnId);
    else this.next();
  }

  private joinAll(turnId: string): void {
    for (const message of this.queue) if (message.joins && !this.joining.has(message.id)) this.join(message, turnId);
  }

  /** What the turn does not take stays in the queue: some turns take nothing, and this one may just be ending. */
  private join(message: QueuedMessage, expectedTurnId: string): void {
    const { id, text, images } = message;
    const input = this.inputOf(text, images);
    this.joining.add(id);
    const params = { threadId: this.threadId, expectedTurnId, clientUserMessageId: id, input };
    this.request("turn/steer", params).catch(() => {
      message.joins = false;
      if (this.joining.settle(id, false)) this.drop([id]);
      this.next();
    });
  }

  async interrupt(): Promise<void> {
    const { threadId, turnId } = this;
    if (turnId) await this.server?.request("turn/interrupt", { threadId, turnId });
    else this.stopping = this.busy;
  }

  stopWork(id: string): Promise<void> {
    return this.background.stop(id);
  }

  answer(itemId: string, answer: PermissionAnswer): ChatItem | undefined {
    const waiting = this.waiting.get(itemId);
    if (!waiting) return undefined;
    this.waiting.delete(itemId);
    waiting.resolve(waiting.ask.reply(answer));
    if (this.waiting.size === 0) this.showStatus();
    // The protocol has no place for a reason, so it follows as a message for the same turn.
    const reason = answer.kind === "deny" ? answer.message?.trim() : undefined;
    if (reason) this.steer(waiting.from, reason);
    return answered(waiting.ask.item, answer);
  }

  /** Codex takes the settings together with the next message, and asks by the old rights until then. */
  async configure(options: ChatOptions): Promise<ChatOptions> {
    Object.assign(this.options, options);
    for (const [id, { ask }] of this.waiting) if (isFree(ask, this.options.permissionMode)) this.settle(id, ALLOWED);
    if (options.model !== undefined) this.showEffort();
    return options;
  }

  async report(): Promise<ChatReport> {
    await this.opened;
    const { threadId } = this;
    const { told, problems } = await askParts({
      limits: () => this.request<CodexRateLimits>("account/rateLimits/read", {}),
      account: () => this.request<CodexAccount>("account/read", {}),
      // With the thread it tells of the connections this conversation has, and opens no new ones.
      servers: () =>
        this.request<CodexParts["servers"]>("mcpServerStatus/list", { threadId, detail: "toolsAndAuthOnly" }),
    });
    const report = { version: this.server?.version, ...codexReport(told, this.tokens), problems };
    tellLimits(this.events, report);
    return report;
  }

  async aside(question: SideQuestion, signal: AbortSignal): Promise<SideAnswer> {
    await this.opened;
    const { model = this.own.model, effort = this.own.effort } = this.options;
    const main = { id: this.threadId, cwd: this.start.path, model, effort, works: this.busy };
    return this.side.ask(main, question, signal);
  }

  close(): void {
    this.closing = true;
    this.server?.close();
  }

  private async open(): Promise<void> {
    const { env, path, profile, vars, started, sessionId, resume, options, browser, tasks } = this.start;
    const asked = [...(browser?.codexOptions ?? []), ...(tasks ? [PLAN_TOOL] : [])];
    const server = await CodexServer.start(
      { env, profile, cwd: path, vars, options: asked },
      {
        notified: (method, params) => this.receive(method, params),
        asked: (method, params, requestId) => this.ask(method, params, requestId),
        ended: (errors) => this.ended(errors),
      },
      (server) => {
        this.server = server;
        started(server.process);
        if (this.closing) server.close();
      },
    );
    const settings = { cwd: path, model: options.model };
    const [opened, fresh] = resume
      ? await Promise.all([
          server.request<Opened>("thread/resume", { threadId: sessionId, ...settings }),
          readRights((method, params) => server.request(method, params), path),
        ])
      : await server.request<Opened>("thread/start", settings).then((fresh) => [fresh, fresh] as const);
    this.usual = rightsOf(fresh);
    this.events.info({ usualMode: modeOf(fresh) });
    this.begin(opened);
    await this.readChoices(server, path);
  }

  private begin({ thread, model, reasoningEffort }: Opened): void {
    this.threadId = thread.id;
    this.settleOpening();
    // Another profile may have gone on with the conversation; only this answer has all of it.
    for (const item of this.reader.history(thread.turns ?? [])) this.events.item(item, true);
    this.own = { model, effort: reasoningEffort ?? undefined };
    const { permissionMode = "default" } = this.options;
    // The user may have chosen another model meanwhile; the next turn takes it.
    this.events.info({ sessionId: thread.id, model: this.options.model ?? model, permissionMode });
    this.showEffort();
    this.busy = false;
    // There was nothing to stop but the start itself.
    if (this.queue.length === 0) this.stopping = false;
    this.next();
  }

  /** If neither the user nor the settings name an effort, Codex takes the one of the model. */
  private showEffort(): void {
    const { model = this.own.model, effort = this.own.effort } = this.options;
    const usual = this.models.find((one) => one.model === model)?.defaultReasoningEffort;
    if (effort ?? usual) this.events.info({ effort: effort ?? usual });
  }

  /** Without these lists the chat still works. */
  private async readChoices(server: CodexServer, path: string): Promise<void> {
    const [models, skills] = await Promise.allSettled([
      server.request<{ data: Model[] }>("model/list"),
      server.request<{ data: { skills: Skill[] }[] }>("skills/list", { cwds: [path] }),
    ]);
    if (models.status === "fulfilled") {
      this.models = models.value.data;
      this.events.info({ models: this.models.filter(({ hidden }) => !hidden).map(chatModel) });
      this.showEffort();
    }
    if (skills.status === "rejected") return;
    this.skills = skills.value.data.flatMap((entry) => entry.skills).filter(({ enabled }) => enabled);
    this.events.info({ commands: this.skills.map(({ name, description }) => ({ name, description })) });
  }

  /** Starts a turn with the next message. Codex would lose a message that waits inside of a stopped turn. */
  private next(): void {
    const message = this.busy ? undefined : this.queue.shift();
    if (!message) return;
    this.busy = true;
    this.showStatus();
    // The answer has the number of the turn already, but Codex refuses to stop a turn before it has told that it began.
    this.request("turn/start", this.turn(message)).catch((error: Error) =>
      this.finish({ id: message.id, status: "failed", error }),
    );
    this.events.taken(message.id);
  }

  private turn({ id, text, images }: ChatMessage): Params {
    const { model, effort, permissionMode = "default" } = this.options;
    return {
      ...{ threadId: this.threadId, clientUserMessageId: id, model, effort },
      ...(RIGHTS[permissionMode] ?? this.usual),
      // Codex can also let a model answer its questions, for some accounts without a word in the settings.
      approvalsReviewer: "user",
      input: this.inputOf(text, images),
    };
  }

  private inputOf(text: string, images: ChatMessage["images"]): Params[] {
    const pictures = images.map(({ mediaType, base64 }) => ({
      ...{ type: "image", url: `data:${mediaType};base64,${base64}` },
    }));
    return [...pictures, ...this.words(text)];
  }

  /** The chat calls a skill by `/name`, and Codex by `$name`. */
  private words(text: string): Params[] {
    const called = text.match(/^\/(\S+)/)?.[1];
    const skill = this.skills.find(({ name }) => name === called);
    if (!skill) return text ? [{ type: "text", text, text_elements: [] }] : [];
    const { name, path } = skill;
    return [
      { type: "skill", name, path },
      { type: "text", text: `$${text.slice(1)}`, text_elements: [] },
    ];
  }

  private steer({ threadId, turnId }: Turn, text: string): void {
    const input = [{ type: "text", text, text_elements: [] }];
    this.request("turn/steer", { threadId, expectedTurnId: turnId, input }).catch((error: Error) => {
      const notice = t().conversation.commentLost(error.message);
      this.events.item({ id: `${turnId}:steer`, type: "notice", level: "error", text: notice });
    });
  }

  /** A question may also come from a subagent that goes on after the turn. */
  private showStatus(): void {
    this.events.info({ status: this.waiting.size > 0 ? "attention" : this.busy ? "working" : "idle" });
  }

  private request<T>(method: string, params: Params): Promise<T> {
    if (!this.server) return Promise.reject(new Error(t().agents.codexNotRunning));
    return this.server.request<T>(method, params);
  }

  private receive(method: string, params: Params): void {
    if (method === "account/rateLimits/updated") this.readLimits(params.rateLimits);
    if (method === "serverRequest/resolved") this.withdraw(params.requestId);
    if (this.side.read(method, params)) return;
    // Subagents have conversations of their own on the same connection.
    if (params.threadId !== this.threadId) {
      const isItem = /^item\/(started|completed)$/.test(method);
      const action = isItem ? this.others.item(params.item as CodexItem) : undefined;
      this.background.read(method, params, this.threadId, action);
      return;
    }
    this.background.read(method, params, this.threadId);
    switch (method) {
      case "turn/started":
        this.begun((params.turn as CodexTurn).id);
        return;
      case "turn/completed":
        this.finish(params.turn as CodexTurn);
        return;
      case "item/started":
      case "item/completed":
        this.show(params.item as CodexItem, method === "item/started");
        return;
      case "item/reasoning/summaryPartAdded":
        this.reader.part(params);
        return;
      case "turn/plan/updated":
        this.events.item(this.reader.plan(params));
        return;
      case "thread/tokenUsage/updated":
        this.readContext(params.tokenUsage);
        return;
      default: {
        const item = this.reader.grow(method, params);
        if (item) this.events.item(item);
      }
    }
  }

  private begun(turnId: string): void {
    this.busy = true;
    this.turnId = turnId;
    this.showStatus();
    if (!this.stopping) {
      this.joinAll(turnId);
      return;
    }
    this.stopping = false;
    // It may have ended by itself meanwhile.
    this.interrupt().catch(() => undefined);
  }

  private show(item: CodexItem, begins: boolean): void {
    // Messages from this chat are already on the screen.
    const own = item.type === "userMessage" && item.clientId;
    if (own) this.joined(own);
    const shown = own ? undefined : this.reader.item(item, begins);
    if (shown) this.events.item(shown);
  }

  /** The turn has the message now. Before that it would lose it, if it were stopped. */
  private joined(id: string): void {
    if (!this.joining.has(id)) return;
    this.joining.settle(id, true);
    this.drop([id]);
    this.events.taken(id);
  }

  private finish(turn: Omit<CodexTurn, "items">): void {
    const { resetsAt } = this;
    for (const item of this.reader.finish(turn, { resetsAt, goesOn: true })) this.events.item(item);
    void this.background.endTurn(this.threadId);
    // Nobody waits for the answers of this turn any more. Subagents may still work and wait for theirs.
    for (const [id, { from }] of this.waiting) if (from.threadId === this.threadId) this.settle(id);
    this.turnId = undefined;
    this.drop(this.joining.end());
    this.busy = false;
    this.stopping = false;
    if (this.queue.length === 0) this.showStatus();
    this.next();
  }

  private readContext(usage: unknown): void {
    const { last, total, modelContextWindow } = usage as {
      last: { totalTokens: number };
      total?: CodexTokens;
      modelContextWindow: number | null;
    };
    this.tokens = total;
    if (!modelContextWindow) return;
    this.events.info({ contextPercent: codexContext(last.totalTokens, modelContextWindow) });
  }

  private readLimits(snapshot: unknown): void {
    const limits = codexLimits(snapshot);
    if (!limits) return;
    const full = [limits.weekly, limits.fiveHour].find((window) => window && window.usedPercent >= 100);
    this.resetsAt = full?.resetsAt ?? null;
    this.events.limits(limits);
  }

  private ask(method: string, params: Params, requestId: string | number): Promise<unknown> | undefined {
    if (this.side.owns(params.threadId)) return Promise.resolve(refusal);
    const inputOf = (itemId: string) => this.reader.input(itemId) ?? this.others.input(itemId);
    const ask = readAsk(method, params, requestId, inputOf);
    if (!ask || typeof ask === "string") {
      const notice = ask || t().conversation.unknownAsk(method);
      this.events.item({ id: `ask:${params.turnId}:${requestId}`, type: "notice", level: "error", text: notice });
      return ask ? Promise.resolve(refusal) : undefined;
    }
    if (isFree(ask, this.options.permissionMode)) {
      this.events.item(answered(ask.item, ALLOWED));
      return Promise.resolve(ask.reply(ALLOWED));
    }
    return new Promise((resolve) => {
      const { threadId, turnId } = params;
      this.waiting.set(ask.item.id, { ask, requestId, from: { threadId, turnId }, resolve });
      this.events.item(ask.item);
      this.showStatus();
    });
  }

  /** Codex no longer waits for the answer. */
  private withdraw(requestId: unknown): void {
    for (const [id, waiting] of this.waiting) if (waiting.requestId === requestId) this.settle(id);
  }

  /** An answer that the user has not given at the card. */
  private settle(id: string, answer: PermissionAnswer = { kind: "deny" }): void {
    const item = this.answer(id, answer);
    if (item) this.events.item(item);
  }

  private ended(errors: string): void {
    this.settleOpening();
    this.side.close();
    for (const item of this.reader.finish({ id: "", status: "closed" })) this.events.item(item);
    for (const id of [...this.waiting.keys()]) this.settle(id);
    this.drop(this.joining.end());
    this.server = undefined;
    this.events.ended(this.closing ? undefined : this.problem || errors || t().agents.ended("Codex"));
  }
}

export const codex: ChatProvider = {
  name: aboutAgent("codex").name,
  modes: [...aboutAgent("codex").modes],
  start: (start, events) => new CodexAgent(start, events),
  sessions: codexSessions,
  askSaved: askArchivedToo,
  load: async (env, _path, threadId, profiles = [null]) => {
    const read = await Promise.allSettled(profiles.map((profile) => readThread<CodexTurn>(env, profile, threadId)));
    const found = read.flatMap((one) => (one.status === "fulfilled" && one.value) || []);
    // From the archive only the profile it belongs to can read, and nobody goes on with it there.
    const failed = !found.some(isInArchive) && read.find((one) => one.status === "rejected");
    if (found.length > 0) {
      const problem = failed ? t().conversation.partly((failed.reason as Error).message) : undefined;
      return { items: new CodexReader().history(newestOf(found).turns), problem };
    }
    if (failed) throw failed.reason;
    return null;
  },
};
