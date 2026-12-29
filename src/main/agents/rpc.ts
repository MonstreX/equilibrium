import type { Readable } from "node:stream";
import { APP_NAME } from "@shared/name";
import type { AgentProcess } from "../env/run";

export const ANSWER_MS = 30_000;
/** Unknown method, in the words of JSON-RPC. */
const NOT_SUPPORTED = { code: -32601, message: `${APP_NAME} does not support this request.` };

export type Params = Record<string, unknown>;

export interface RpcEvents {
  notified?(method: string, params: Params): void;
  /** The agent asks and waits; without an answer it is told that the app does not know the question. */
  asked?(method: string, params: Params, requestId: string | number): Promise<unknown> | undefined;
  /** The process has ended; the text is what it has said about it. */
  ended?(errors: string): void;
}

/** What the user is told if something goes wrong. */
export interface RpcWords {
  ended(): string;
  silent(method: string): string;
  failed(): string;
}

interface Failure {
  code?: number;
  message?: string;
  data?: unknown;
}

/** The library of the Agent Client Protocol says only "Internal error" and puts the reason beside it. */
function reasonOf({ message = "", data }: Failure): string {
  const details = typeof data === "object" && data !== null ? (data as { details?: unknown }).details : data;
  if (typeof details !== "string" || message.includes(details)) return message;
  return message ? `${message}: ${details}` : details;
}

interface Message {
  jsonrpc?: "2.0";
  id?: string | number;
  method?: string;
  params?: Params | null;
  result?: unknown;
  error?: Failure;
}

interface Waiting {
  resolve(result: unknown): void;
  reject(error: Error): void;
}

function parse(line: string): Message | null {
  try {
    const message: unknown = JSON.parse(line);
    return typeof message === "object" ? (message as Message | null) : null;
  } catch {
    // Something else has printed a line.
    return null;
  }
}

/**
 * Reads lines that end with `\n` and nothing else. `readline` of newer versions of Node also ends them at U+2028 and
 * U+2029, which stand in messages as they are.
 */
export function readLines(stream: Readable, read: (line: string) => void): void {
  let parts: string[] = [];
  stream.setEncoding("utf8").on("data", (data: string) => {
    const lines = data.split("\n");
    const rest = lines.pop() ?? "";
    for (const line of lines) {
      read(parts.join("") + line);
      parts = [];
    }
    parts.push(rest);
  });
}

/** A running program that speaks JSON-RPC: one message in a line, questions go both ways. */
export class JsonRpc {
  private readonly waiting = new Map<string | number, Waiting>();
  private lastId = 0;
  private errors = "";

  constructor(
    readonly process: AgentProcess,
    private readonly events: RpcEvents,
    private readonly words: RpcWords,
    /** Stands in every message; Codex does without the version of the protocol. */
    private readonly head: Pick<Message, "jsonrpc"> = {},
  ) {
    process.stderr.setEncoding("utf8").on("data", (text: string) => {
      this.errors = (this.errors + text).slice(-2000);
    });
    // The process may end while it is written to; its end tells the reason.
    process.stdin.on("error", () => undefined);
    process.once("error", (error) => this.end(error.message));
    process.once("close", () => this.end(this.errors.trim()));
    readLines(process.stdout, (line) => this.receive(parse(line)));
  }

  /** Without `patience` the answer may take as long as it needs. */
  request<T>(method: string, params: Params = {}, patience: number | null = ANSWER_MS): Promise<T> {
    this.lastId++;
    const id = this.lastId;
    return new Promise<T>((resolve, reject) => {
      const giveUp = () => this.waiting.get(id)?.reject(new Error(this.words.silent(method)));
      const timer = patience === null ? undefined : setTimeout(giveUp, patience);
      const settle = () => {
        clearTimeout(timer);
        this.waiting.delete(id);
      };
      this.waiting.set(id, {
        resolve: (result) => {
          settle();
          resolve(result as T);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: Params): void {
    this.write({ method, ...(params ? { params } : {}) });
  }

  /** The program ends when nobody can ask it anything more. */
  close(): void {
    this.process.stdin.end();
  }

  private write(message: Message): void {
    this.process.stdin.write(`${JSON.stringify({ ...this.head, ...message })}\n`);
  }

  /** One message that is not as it should be must not take the others with it. */
  private receive(message: Message | null): void {
    if (!message) return;
    try {
      this.take(message);
    } catch (error) {
      console.error("A message of an agent was not understood:", error);
      const { id, method } = message;
      if (method && id !== undefined)
        this.write({ id, error: { ...NOT_SUPPORTED, message: (error as Error).message } });
    }
  }

  private take(message: Message): void {
    const { id, method, result, error } = message;
    const params = message.params ?? {};
    if (method === undefined) {
      if (id === undefined) return;
      if (error) this.waiting.get(id)?.reject(new Error(reasonOf(error) || this.words.failed()));
      else this.waiting.get(id)?.resolve(result);
    } else if (id === undefined) this.events.notified?.(method, params);
    else this.answer(id, method, params);
  }

  private answer(id: string | number, method: string, params: Params): void {
    const answer = this.events.asked?.(method, params, id);
    if (!answer) {
      this.write({ id, error: NOT_SUPPORTED });
      return;
    }
    answer.then(
      (result) => this.write({ id, result }),
      (error: Error) => this.write({ id, error: { ...NOT_SUPPORTED, message: error.message } }),
    );
  }

  private end(reason: string): void {
    for (const { reject } of [...this.waiting.values()]) reject(new Error(reason || this.words.ended()));
    this.events.ended?.(reason);
    this.events.ended = undefined;
  }
}
