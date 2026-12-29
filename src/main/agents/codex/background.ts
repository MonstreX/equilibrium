import { t } from "@shared/texts";
import type { BackgroundWork, ChatItem } from "@shared/types";
import type { AgentEvents } from "../../chat/agent";
import type { Params } from "../rpc";
import type { CodexItem, CodexReader } from "./reader";

interface Agent {
  work: BackgroundWork;
  turnId: string;
}

interface Command {
  work: BackgroundWork;
  /** It has a card in the chat; the commands of subagents have none. */
  isShown: boolean;
  threadId: string;
  itemId: string;
  /** Known when Codex has gone on without waiting for its end. */
  processId?: string;
}

interface LivePage {
  data: { itemId: string; processId: string }[];
  nextCursor?: string | null;
}

type Request = <T>(method: string, params: Params) => Promise<T>;

/** Only a model that has got its answer thinks or speaks again. */
const GOES_ON = ["agentMessage", "reasoning"];
/** Commands that live on. The requests are not in the documentation of the protocol; tried with 0.179.0. */
const TERMINALS = "thread/backgroundTerminals";

/** Follows what Codex does beside its answer: subagents, each with a conversation of its own, and commands. */
export class CodexBackground {
  private readonly agents = new Map<string, Agent>();
  /** All that have not ended; those with a process are in the background. */
  private readonly commands = new Map<string, Command>();
  /** What subagents have been told to do, by their conversations. */
  private readonly orders = new Map<string, string>();
  private told = "[]";

  constructor(
    /** Reads the conversation of the chat itself. */
    private readonly reader: CodexReader,
    private readonly request: Request,
    private readonly events: Pick<AgentEvents, "item" | "info">,
  ) {}

  /** `action` is what a message about a subagent shows. */
  read(method: string, params: Params, mainId: string, action?: ChatItem): void {
    const threadId = String(params.threadId);
    const item = params.item as CodexItem | undefined;
    if (method === "turn/started" && threadId !== mainId) this.begin(threadId, (params.turn as { id: string }).id);
    else if (method === "thread/tokenUsage/updated") this.count(threadId, params.tokenUsage);
    else if (item && /^item\/(started|completed)$/.test(method)) {
      this.follow(threadId, item, method === "item/started", threadId === mainId);
      const agent = this.agents.get(threadId);
      if (agent && action?.type === "tool") agent.work.tool = action.name;
    } else if (method === "turn/completed") this.agents.delete(threadId);
    else return;
    this.tell();
    if (method === "turn/completed" && threadId !== mainId) void this.check(threadId, true);
  }

  /** After the end of an answer: its commands go on, or nobody will ever tell of their end. */
  async endTurn(mainId: string): Promise<void> {
    const open = this.reader.commands();
    const live = await this.check(mainId, true);
    this.fail(open.filter((id) => !live.has(id)));
  }

  async stop(id: string): Promise<void> {
    const agent = this.agents.get(id);
    const command = this.commands.get(id);
    if (agent) await this.request("turn/interrupt", { threadId: id, turnId: agent.turnId });
    else if (command?.processId) {
      const { threadId, processId, itemId, isShown } = command;
      const stop = { threadId, processId };
      const { terminated } = await this.request<{ terminated?: boolean }>(`${TERMINALS}/terminate`, stop);
      if (terminated !== false) return;
      if ((await this.live(threadId)).has(itemId)) throw new Error(t().agents.notStopped);
      // It had ended already, and nobody has told of it.
      this.commands.delete(id);
      this.tell();
      if (isShown) this.fail([itemId]);
    }
  }

  private fail(itemIds: string[]): void {
    for (const item of this.reader.fail(itemIds)) this.events.item(item);
  }

  private tell(): void {
    const commands = [...this.commands.values()].filter(({ processId }) => processId);
    const background = [...this.agents.values(), ...commands].map(({ work }) => ({ ...work }));
    const text = JSON.stringify(background);
    if (text === this.told) return;
    this.told = text;
    this.events.info({ background });
  }

  /** Asks which commands Codex has not waited for. After the end of an answer the others are over. */
  private async check(threadId: string, isEnd: boolean): Promise<Set<string>> {
    const open = [...this.commands].filter(([, command]) => command.threadId === threadId);
    if (open.length === 0) return new Set();
    const live = await this.live(threadId).catch(() => new Map<string, string>());
    for (const [id, command] of open) {
      command.processId = live.get(command.itemId) ?? command.processId;
      if (isEnd && !live.has(command.itemId)) this.commands.delete(id);
    }
    this.tell();
    return new Set(live.keys());
  }

  /** The processes of the commands that live on, by the numbers of their items. */
  private async live(threadId: string): Promise<Map<string, string>> {
    const live = new Map<string, string>();
    let cursor: string | null | undefined;
    do {
      const page: LivePage = await this.request(`${TERMINALS}/list`, { threadId, ...(cursor && { cursor }) });
      for (const { itemId, processId } of page.data) live.set(itemId, processId);
      cursor = page.nextCursor;
    } while (cursor);
    return live;
  }

  private begin(id: string, turnId: string): void {
    const text = this.orders.get(id) ?? "";
    this.agents.set(id, { turnId, work: { id, kind: "agent", text, since: Date.now() } });
  }

  private count(threadId: string, usage: unknown): void {
    const agent = this.agents.get(threadId);
    const { total } = usage as { total?: { totalTokens?: number } };
    if (agent) agent.work.tokens = total?.totalTokens || undefined;
  }

  private follow(threadId: string, item: CodexItem, begins: boolean, isShown: boolean): void {
    // Two conversations may give the same number to their commands.
    const id = `${threadId}:${item.id}`;
    if (!begins) this.commands.delete(id);
    else if (item.type === "commandExecution") {
      const work: BackgroundWork = { id, kind: "command", text: item.command ?? "", since: Date.now() };
      this.commands.set(id, { work, isShown, threadId, itemId: item.id });
    } else if (GOES_ON.includes(item.type)) void this.check(threadId, false);
    if (item.type !== "collabAgentToolCall" || !item.prompt) return;
    for (const child of item.receiverThreadIds ?? []) {
      this.orders.set(child, item.prompt);
      const agent = this.agents.get(child);
      if (agent) agent.work.text = item.prompt;
    }
  }
}
