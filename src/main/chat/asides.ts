import type { SideAnswer, SideQuestion } from "@shared/types";
import type { ChatAgent } from "./agent";

/** Questions beside the conversations, one at a time in each chat. */
export class Asides {
  private readonly open = new Map<string, AbortController>();

  /** `awake` returns the agent of a chat and starts it if need be. */
  constructor(private readonly awake: (tabId: string) => Promise<ChatAgent>) {}

  async ask(tabId: string, question: SideQuestion): Promise<SideAnswer> {
    this.stop(tabId);
    const own = new AbortController();
    this.open.set(tabId, own);
    try {
      const agent = await this.awake(tabId);
      own.signal.throwIfAborted();
      return await agent.aside(question, own.signal);
    } finally {
      if (this.open.get(tabId) === own) this.open.delete(tabId);
    }
  }

  stop(tabId: string): void {
    this.open.get(tabId)?.abort();
  }
}
