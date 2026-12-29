import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import type { SessionRef, TextMatch, TextProgress } from "@shared/api";
import { t } from "@shared/texts";
import type { EnvId, ProviderId } from "@shared/types";
import type { KeptSession } from "./agent";

/** What the thread with the index does, see `TextIndex`. */
export interface TextCalls {
  read(sessions: KeptSession[], provider: ProviderId, isAnew: boolean): TextProgress;
  find(query: string): TextMatch[];
  remove(ref: SessionRef): void;
  keep(env: EnvId, provider: ProviderId, sessions: SessionRef[]): void;
  size(): number;
  clear(): void;
}

export type TextCall = {
  [K in keyof TextCalls]: { id: number; method: K; args: Parameters<TextCalls[K]> };
}[keyof TextCalls];
/** `stop`: the number of a reading that is to end early. */
export type TextOrder = TextCall | { stop: number };
export interface TextAnswer {
  id: number;
  value?: unknown;
  error?: string;
  /** The index was damaged and is deleted. */
  isDamaged?: boolean;
}

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

/**
 * The index of texts in a thread of its own (ADR-0008): the terminals and the chats of the core must not wait for it. The
 * thread is started by the first question.
 */
export class Texts {
  private thread: Worker | undefined;
  private number = 0;
  private readonly waiting = new Map<number, Waiting>();

  /** `script`: the built `text-worker.ts`; `file`: the index. */
  constructor(
    private readonly script: string,
    private readonly file: string,
  ) {}

  read(sessions: KeptSession[], provider: ProviderId, signal: AbortSignal, isAnew = false): Promise<TextProgress> {
    const reading = this.ask("read", sessions, provider, isAnew);
    const order: TextOrder = { stop: this.number };
    const stop = () => this.thread?.postMessage(order);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    return reading.finally(() => signal.removeEventListener("abort", stop));
  }

  find(query: string): Promise<TextMatch[]> {
    return this.ask("find", query);
  }

  async remove(ref: SessionRef): Promise<void> {
    if (this.isThere()) await this.ask("remove", ref);
  }

  async keep(env: EnvId, provider: ProviderId, sessions: SessionRef[]): Promise<void> {
    const refs = sessions.map(({ sessionId, place }) => ({ env, provider, sessionId, place }));
    if (this.isThere()) await this.ask("keep", env, provider, refs);
  }

  async size(): Promise<number> {
    return this.isThere() ? this.ask("size") : 0;
  }

  async clear(): Promise<void> {
    if (this.isThere()) await this.ask("clear");
  }

  /** Ends the thread. */
  async close(): Promise<void> {
    await this.thread?.terminate();
  }

  private isThere(): boolean {
    return this.thread !== undefined || existsSync(this.file);
  }

  private ask<K extends keyof TextCalls>(method: K, ...args: Parameters<TextCalls[K]>) {
    this.thread ??= this.start();
    const id = ++this.number;
    const answer = new Promise<ReturnType<TextCalls[K]>>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as Waiting["resolve"], reject });
    });
    this.thread.postMessage({ id, method, args });
    return answer;
  }

  private start(): Worker {
    const thread = new Worker(this.script, { workerData: this.file });
    // It does not keep the core alive.
    thread.unref();
    thread.on("message", ({ id, value, error, isDamaged }: TextAnswer) => {
      const asked = this.waiting.get(id);
      this.waiting.delete(id);
      if (error === undefined) asked?.resolve(value);
      else asked?.reject(new Error(isDamaged ? t().disk.textsDamaged : error));
    });
    const end = (error: Error) => {
      if (this.thread !== thread) return;
      // The next question starts another one.
      this.thread = undefined;
      for (const { reject } of this.waiting.values()) reject(error);
      this.waiting.clear();
    };
    thread.on("error", end);
    thread.on("exit", (code) => end(new Error(`The index of texts has ended with the code ${code}`)));
    return thread;
  }
}
