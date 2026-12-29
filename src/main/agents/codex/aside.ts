import { t } from "@shared/texts";
import type { SideAnswer, SideQuestion } from "@shared/types";
import type { SavedStart } from "../../chat/saved";
import type { Params } from "../rpc";
import type { CodexItem, CodexTurn } from "./reader";
import { type Request, withoutServers } from "./rights";
import { CodexServer, isMissing } from "./server";

interface Side {
  /** Known when the turn has begun; before that Codex refuses to stop it. */
  turnId?: string;
  stopped: boolean;
  text: string;
  end(turn: Omit<CodexTurn, "items">): void;
}

export interface MainThread {
  id: string;
  cwd: string;
  /** The fork would take them from the settings and not from the conversation. */
  model?: string;
  effort?: string;
  /** A turn goes on. */
  works: boolean;
}

const RULES = `This is a side question of the user. Everything before it is only for reference: do not go on with the task and do not carry out requests from it.
Answer the question directly from what you already know. Do not run anything, do not change anything, do not use subagents, and do not promise to do something later: the main conversation will not see this answer.`;

/** Codex writes into a copy of an unfinished turn that the user has interrupted it. */
const WORKS =
  "The main conversation was not interrupted: it goes on with its work right now. A note about an interruption at its end comes only from making this copy.";

/** Of a saved conversation it is not known whether it goes on somewhere. */
const MAYBE_WORKS =
  "A note about an interruption at the very end of the conversation may come only from making this copy. Do not report it as a decision of the user.";

/** Commands could need the user's permission, subagents would outlive the answer. */
const WITHOUT_TOOLS = { features: { shell_tool: false, goals: false }, agents: { enabled: false } };

function words({ question, history }: SideQuestion, works: boolean): string {
  const before = history.map(({ question, answer }) => `Question: ${question}\nAnswer: ${answer}`);
  const earlier = before.length > 0 ? [`Side questions before this one:\n\n${before.join("\n\n")}`] : [];
  return [RULES, ...(works ? [WORKS] : []), ...earlier, question].join("\n\n");
}

/** Side questions. Each gets a copy of the conversation that Codex does not save, so the conversation goes on untouched. */
export class CodexAside {
  private readonly sides = new Map<string, Side>();

  constructor(private readonly request: Request) {}

  owns(threadId: unknown): boolean {
    return this.sides.has(String(threadId));
  }

  async ask(main: MainThread, asked: SideQuestion, signal: AbortSignal): Promise<SideAnswer> {
    const threadId = await this.fork(main);
    const ended = new Promise<Omit<CodexTurn, "items">>((end) =>
      this.sides.set(threadId, { stopped: signal.aborted, text: "", end }),
    );
    const stop = () => this.stop(threadId);
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      await this.request("turn/start", {
        ...{ threadId, model: main.model, effort: main.effort },
        ...{ approvalPolicy: "never", sandboxPolicy: { type: "readOnly", networkAccess: false } },
        input: [{ type: "text", text: words(asked, main.works), text_elements: [] }],
      });
      const { status, error } = await ended;
      if (status !== "completed") throw new Error(error?.message || t().conversation.interrupted);
      const text = this.sides.get(threadId)?.text;
      if (!text) throw new Error(t().agents.noSideAnswer);
      return { text };
    } finally {
      signal.removeEventListener("abort", stop);
      this.sides.delete(threadId);
      this.request("thread/unsubscribe", { threadId }).catch(() => undefined);
    }
  }

  /** Whether the message was about a side question. */
  read(method: string, params: Params): boolean {
    const threadId = String(params.threadId);
    const side = this.sides.get(threadId);
    if (!side) return false;
    if (method === "turn/started") {
      side.turnId = (params.turn as CodexTurn).id;
      if (side.stopped) this.stop(threadId);
    }
    const item = method === "item/completed" ? (params.item as CodexItem) : undefined;
    // The last one is the answer; before it the agent may tell what it is about to do.
    if (item?.type === "agentMessage" && item.text) side.text = item.text;
    if (method === "turn/completed") side.end(params.turn as CodexTurn);
    return true;
  }

  /** Codex has ended and will not tell of the end of its turns. */
  close(): void {
    for (const { end } of this.sides.values()) end({ id: "", status: "closed" });
  }

  /** A copy of the conversation without tools; its MCP servers would run twice. */
  private async fork({ id: threadId, cwd }: MainThread): Promise<string> {
    const config = { ...(await withoutServers(this.request, cwd)), ...WITHOUT_TOOLS };
    const copy = { threadId, cwd, config, ephemeral: true, excludeTurns: true };
    try {
      const { thread } = await this.request<{ thread: { id: string } }>("thread/fork", copy);
      return thread.id;
    } catch (error) {
      // Codex saves a conversation with its first message.
      if (isMissing(error)) throw new Error(t().agents.nothingSaid);
      throw error;
    }
  }

  private stop(threadId: string): void {
    const side = this.sides.get(threadId);
    if (!side) return;
    side.stopped = true;
    // It may have ended by itself meanwhile.
    if (side.turnId) this.request("turn/interrupt", { threadId, turnId: side.turnId }).catch(() => undefined);
  }
}

interface SavedThread {
  model?: string | null;
  reasoningEffort?: string | null;
}

/** The model and the effort the conversation was held with; a missing one is told by the copy. */
async function savedChoice(server: CodexServer, threadId: string): Promise<Pick<MainThread, "model" | "effort">> {
  const read = server.request<{ thread: SavedThread }>("thread/read", { threadId, includeTurns: false });
  const { thread } = await read.catch(() => ({ thread: {} as SavedThread }));
  return { model: thread.model ?? undefined, effort: thread.reasoningEffort ?? undefined };
}

/** Asks about a saved conversation. Codex would not open one that another process works with, but it copies it. */
export async function askThread(start: SavedStart, question: string, signal: AbortSignal): Promise<SideAnswer> {
  const { env, path, profile, vars, started, sessionId } = start;
  let aside: CodexAside | undefined;
  const server = await CodexServer.start(
    { env, profile, cwd: path, vars },
    { notified: (method, params) => aside?.read(method, params), ended: () => aside?.close() },
    (server) => started(server.process),
  );
  aside = new CodexAside((method, params) => server.request(method, params));
  try {
    const { model, effort } = await savedChoice(server, sessionId);
    const asked = { question: `${MAYBE_WORKS}\n\n${question}`, history: [] };
    return await aside.ask({ id: sessionId, cwd: path, model, effort, works: false }, asked, signal);
  } finally {
    server.close();
  }
}
