import { randomUUID } from "node:crypto";
import { t } from "@shared/texts";
import type { ChatInfo, ChatItem, ChatReport, ModelUse, PermissionAnswer, SideAnswer } from "@shared/types";
import { SERVER_NAME } from "../../browser/tools";
import type { AgentEvents, AgentStart, ChatAgent, ChatMessage, ChatOptions } from "../../chat/agent";
import { NotInstalled } from "../../env/find";
import type { Params } from "../rpc";
import { AcpOptions, type ConfigOption, type Told } from "./options";
import { AcpReader, type AcpTool, type AcpUpdate, describeAcpTool, resultOf } from "./reader";
import { type AcpProgram, AcpServer } from "./server";

type AskItem = Extract<ChatItem, { type: "permission" }>;

interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

interface Waiting {
  item: AskItem;
  options: PermissionOption[];
  resolve(result: unknown): void;
}

interface Session extends Told {
  sessionId?: string;
}

/** The numbers of one turn. */
interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  cachedReadTokens?: number | null;
  cachedWriteTokens?: number | null;
}

interface Update extends AcpUpdate {
  availableCommands?: { name: string; description?: string }[];
  currentModeId?: string;
  configOptions?: ConfigOption[];
  used?: number;
  size?: number;
  cost?: { amount: number; currency: string } | null;
}

const CANCELLED = { outcome: { outcome: "cancelled" } };
/** An agent may read the whole conversation before it goes on with it. */
const OPEN_MS = 120_000;
/** So long the end waits until an empty conversation is deleted. */
const DELETE_MS = 1500;

/** What the agent offers for an answer of the user, the best one first. */
const KINDS: Record<"allow" | "always" | "deny", string[]> = {
  allow: ["allow_once"],
  always: ["allow_always"],
  deny: ["reject_once", "reject_always"],
};

const blocksOf = ({ text, images }: ChatMessage) => [
  ...images.map(({ mediaType, base64 }) => ({ type: "image", mimeType: mediaType, data: base64 })),
  ...(text ? [{ type: "text", text }] : []),
];

/** A conversation with an agent that speaks the Agent Client Protocol. */
export class AcpAgent implements ChatAgent {
  private readonly reader = new AcpReader();
  private readonly options = new AcpOptions();
  private readonly waiting = new Map<string, Waiting>();
  private readonly queue: ChatMessage[] = [];
  private readonly opened: Promise<void>;
  private server: AcpServer | undefined;
  private sessionId = "";
  /** What the agent tells while it opens a saved conversation is known already. */
  private isOpen = false;
  /** While the choices of the user are being set, no turn begins: it would run with others. */
  private settling = 1;
  /** One choice after the other: the last one of the user is the one that stays. */
  private choosing: Promise<void> = Promise.resolve();
  /** Why an action was refused. The agent gets it as the next message. */
  private readonly reasons = new Set<string>();
  /** Nothing has been said in this new conversation, so nobody would miss it. */
  private isEmpty = false;
  private isWorking = false;
  private closing = false;
  private isOver = false;
  private readonly use: ModelUse = { input: 0, output: 0, cacheRead: 0 };

  constructor(
    private readonly program: AcpProgram,
    private readonly start: AgentStart,
    private readonly events: AgentEvents,
  ) {
    this.opened = this.open();
    this.opened.catch((error: Error) => {
      const { server } = this;
      // The process may stay although nobody asks it anything more, and the user has to know now.
      this.ended(error instanceof NotInstalled ? error : error.message);
      server?.close();
    });
  }

  send(message: ChatMessage): void {
    this.queue.push(message);
    this.next();
  }

  async interrupt(): Promise<void> {
    if (!this.isWorking) {
      // The agent is still being started: what would begin the turn is not sent at all.
      const message = this.settling > 0 ? this.queue.shift() : undefined;
      if (message) {
        this.events.taken(message.id);
        this.events.item({ id: randomUUID(), type: "notice", level: "info", text: t().conversation.stopped });
        this.showStatus();
      }
      return;
    }
    for (const id of [...this.waiting.keys()]) this.refuse(id);
    this.server?.notify("session/cancel", { sessionId: this.sessionId });
  }

  /** This protocol has no work beside the answer. */
  stopWork(): Promise<void> {
    return Promise.resolve();
  }

  answer(itemId: string, answer: PermissionAnswer): ChatItem | undefined {
    const waiting = this.waiting.get(itemId);
    if (!waiting) return undefined;
    this.waiting.delete(itemId);
    const kind = answer.kind === "answers" ? "deny" : answer.kind;
    const chosen = waiting.options.find((option) => KINDS[kind].includes(option.kind));
    waiting.resolve(chosen ? { outcome: { outcome: "selected", optionId: chosen.optionId } } : CANCELLED);
    this.showStatus();
    // The protocol has no place for a reason, so it follows as a message.
    const reason = answer.kind === "deny" ? answer.message?.trim() : undefined;
    if (reason) this.addReason(reason);
    // Without a choice for this answer the agent does nothing.
    const isAllowed = chosen !== undefined && kind !== "deny";
    return { ...waiting.item, answer: isAllowed ? (kind === "always" ? "always" : "allowed") : "denied" };
  }

  async configure(wanted: ChatOptions): Promise<ChatOptions> {
    // At once, also while the agent is being started: a message sent after the choice must not run without it.
    this.settling++;
    const opened = this.opened.catch(() => undefined);
    const done = this.choosing.then(() => opened).then(() => (this.isOver ? undefined : this.choose(wanted)));
    this.choosing = done.catch(() => undefined);
    try {
      await done;
    } finally {
      this.settling--;
      this.checkMode(wanted);
      this.next();
    }
    // It is for the next start.
    if (this.isOver) return wanted;
    const { now } = this.options;
    this.tellOptions();
    return Object.fromEntries(Object.keys(wanted).map((part) => [part, now[part as keyof ChatOptions]]));
  }

  async report(): Promise<ChatReport> {
    await this.opened;
    const { input, output } = this.use;
    const models = input + output > 0 ? [{ ...this.use }] : [];
    return { version: this.server?.version, limits: [], models, servers: [], problems: [] };
  }

  aside(): Promise<SideAnswer> {
    return Promise.reject(new Error(t().agents.noSideAnswer));
  }

  close(): void {
    this.closing = true;
    const { server, sessionId } = this;
    if (!this.isEmpty || !server?.can.remove) {
      server?.close();
      return;
    }
    server
      .request("session/delete", { sessionId }, DELETE_MS)
      // It stays in the list of the agent.
      .catch(() => undefined)
      .finally(() => server.close());
  }

  private async open(): Promise<void> {
    const { program } = this;
    const { env, path, vars, started, sessionId, resume, browser, options } = this.start;
    const server = await AcpServer.start(
      { program, env, cwd: path, vars },
      {
        notified: (method, params) => method === "session/update" && this.update(params.update as Update | undefined),
        asked: (method, params) => (method === "session/request_permission" ? this.ask(params) : undefined),
        ended: (errors) => this.ended(errors),
      },
      (begun) => {
        this.server = begun;
        started(begun.process);
        // The chat was closed before its agent was there.
        if (this.closing) begun.close();
      },
    );
    const tools = browser?.program;
    const mcpServers = tools
      ? [{ name: SERVER_NAME, ...tools, env: Object.entries(tools.env).map(([name, value]) => ({ name, value })) }]
      : [];
    const place = { cwd: path, mcpServers };
    const way = resume ? this.wayBack(server) : undefined;
    const session = await (way
      ? server.request<Session>(way, { sessionId, ...place }, OPEN_MS)
      : server.request<Session>("session/new", place, OPEN_MS));
    this.sessionId = way ? sessionId : (session.sessionId ?? "");
    this.isEmpty = !way;
    this.options.tell(session);
    this.isOpen = true;
    if (way) this.events.info({ sessionId });
    await this.restore(options);
    if (this.isOver) return;
    this.tellOptions();
    this.settling--;
    this.next();
  }

  private wayBack({ can }: AcpServer): string | undefined {
    if (can.resume) return "session/resume";
    if (can.load) return "session/load";
    const text = t().agents.cannotContinue(this.program.name);
    this.events.item({ id: randomUUID(), type: "notice", level: "error", text });
    return undefined;
  }

  /** What the agent does not take any more must not close the conversation: the user can choose something else. */
  private async restore({ model, effort, permissionMode }: ChatOptions): Promise<void> {
    for (const wanted of [{ model }, { effort }, { permissionMode }]) {
      await this.choose(wanted).catch(({ message: text }: Error) => {
        // An agent that has ended has told the reason already.
        if (this.isOver || this.closing) return;
        this.events.item({ id: randomUUID(), type: "notice", level: "error", text });
      });
    }
    this.checkMode({ permissionMode });
  }

  /** Nothing may run with other rights than the user has chosen. */
  private checkMode({ permissionMode: wanted }: ChatOptions): void {
    if (!wanted || this.isOver || wanted === this.options.now.permissionMode) return;
    for (const { id } of this.queue.splice(0)) this.events.taken(id);
    const text = t().agents.modeRefused(this.program.name, wanted);
    this.events.item({ id: randomUUID(), type: "notice", level: "error", text });
    this.showStatus();
  }

  private async choose(wanted: ChatOptions): Promise<void> {
    // Another model may have other efforts.
    for (const part of ["model", "effort", "permissionMode"] as const) {
      const value = wanted[part];
      if (value && value !== this.options.now[part]) await this.set(part, value);
    }
  }

  private async set(part: keyof ChatOptions, value: string): Promise<void> {
    const change = this.options.change(part, value);
    if (!change) return;
    const { method, params } = change;
    const told = await this.server?.request<Session>(method, { sessionId: this.sessionId, ...params });
    this.options.tell(told ?? {});
    this.options.isNow(part, value);
  }

  private next(): void {
    if (this.settling > 0 || this.isWorking) return;
    const message = this.queue.shift();
    if (!message) return;
    this.isWorking = true;
    // From now on there is something to come back to.
    if (this.isEmpty) this.events.info({ sessionId: this.sessionId });
    this.isEmpty = false;
    this.events.taken(message.id);
    this.showStatus();
    void this.turn(message);
  }

  private async turn(message: ChatMessage): Promise<void> {
    const { server, sessionId } = this;
    const prompt = blocksOf(message);
    let notice: { level: "info" | "error"; text: string } | undefined;
    try {
      if (message.images.length > 0 && !server?.can.images) throw new Error(t().agents.noImages(this.program.name));
      const told = await server?.request<{ stopReason?: string; usage?: Usage | null }>(
        "session/prompt",
        { sessionId, prompt },
        null,
      );
      this.count(told?.usage ?? {});
      notice = this.noticeOf(told?.stopReason);
    } catch (error) {
      // The end of the process has its own message.
      if (!this.server) return;
      notice = { level: "error", text: (error as Error).message };
    }
    for (const id of [...this.waiting.keys()]) this.refuse(id);
    for (const item of this.reader.finish()) this.events.item(item);
    if (notice) this.events.item({ id: randomUUID(), type: "notice", ...notice });
    this.isWorking = false;
    this.showStatus();
    this.next();
  }

  private noticeOf(reason: string | undefined): { level: "info" | "error"; text: string } | undefined {
    if (reason === "cancelled") return { level: "info", text: t().conversation.stopped };
    if (reason === undefined || reason === "end_turn") return undefined;
    return { level: "error", text: t().agents.stoppedBecause(this.program.name, reason) };
  }

  private count({ inputTokens = 0, outputTokens = 0, cachedReadTokens, cachedWriteTokens }: Usage): void {
    this.use.input += inputTokens;
    this.use.output += outputTokens;
    this.use.cacheRead += cachedReadTokens ?? 0;
    if (cachedWriteTokens) this.use.cacheWrite = (this.use.cacheWrite ?? 0) + cachedWriteTokens;
  }

  private update(update: Update | undefined): void {
    if (!update?.sessionUpdate || this.isOver) return;
    const { sessionUpdate } = update;
    if (sessionUpdate === "available_commands_update") {
      const commands = update.availableCommands?.map(({ name, description }) => ({ name, description }));
      this.events.info({ commands: commands ?? [] });
    } else if (sessionUpdate === "config_option_update" || sessionUpdate === "current_mode_update") {
      this.options.tell(update);
      if (update.currentModeId) this.options.isNow("permissionMode", update.currentModeId);
      if (this.isOpen) this.tellOptions();
    } else if (sessionUpdate === "usage_update") this.fill(update);
    // Of a saved conversation the window has read the messages before; the user's own ones it has anyway.
    else if (this.isOpen && sessionUpdate !== "user_message_chunk") {
      for (const item of this.reader.read(update)) this.events.item(item);
    }
  }

  /** How full the context is, and what the conversation has cost. */
  private fill({ used, size, cost }: Update): void {
    if (used !== undefined && size) this.events.info({ contextPercent: Math.min(100, (used / size) * 100) });
    if (cost?.currency === "USD") this.use.costUsd = cost.amount;
  }

  private ask(params: Params): Promise<unknown> {
    const { toolCall, options } = params as { toolCall: AcpTool; options: PermissionOption[] };
    const asked = this.reader.known(toolCall);
    const { name: tool, input } = describeAcpTool(asked);
    const reason = resultOf(asked);
    const always = options.find(({ kind }) => KINDS.always.includes(kind))?.name;
    const onlyAlways = always !== undefined && !options.some(({ kind }) => KINDS.allow.includes(kind));
    const item: AskItem = {
      ...{ id: `ask:${randomUUID()}`, type: "permission", tool, input },
      ...(reason ? { reason } : {}),
      ...(always ? { always } : {}),
      ...(onlyAlways ? { onlyAlways } : {}),
    };
    return new Promise((resolve) => {
      this.waiting.set(item.id, { item, options, resolve });
      this.events.item(item);
      this.showStatus();
    });
  }

  /** Nobody can answer the question any more. */
  private refuse(id: string): void {
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    this.waiting.delete(id);
    waiting.resolve(CANCELLED);
    this.events.item({ ...waiting.item, answer: "denied" });
  }

  private addReason(text: string): void {
    const id = randomUUID();
    this.events.item({ id, type: "user", text, queued: true });
    this.queue.unshift({ id, text, images: [] });
    this.reasons.add(id);
  }

  private tellOptions(): void {
    this.events.info(this.options.info);
  }

  private showStatus(): void {
    const turn: ChatInfo["status"] = this.isWorking ? "working" : "idle";
    this.events.info({ status: this.waiting.size > 0 ? "attention" : turn });
  }

  private ended(errors: string | Error): void {
    if (this.isOver) return;
    this.isOver = true;
    this.server = undefined;
    for (const id of [...this.waiting.keys()]) this.refuse(id);
    for (const item of this.reader.finish()) this.events.item(item);
    // The chat gives back what the user has sent, but it does not know of these.
    for (const { id, text } of this.queue.splice(0).filter(({ id }) => this.reasons.has(id))) {
      this.events.item({ id, type: "user", text });
      this.events.item({ id: randomUUID(), type: "notice", level: "error", text: t().agents.reasonLost });
    }
    this.events.ended(this.closing ? undefined : errors || t().agents.ended(this.program.name));
  }
}
