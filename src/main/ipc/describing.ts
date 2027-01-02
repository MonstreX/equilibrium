import type { Described } from "@shared/git";
import type { ChatAgent } from "../chat/agent";
import { Asides } from "../chat/asides";
import { askForMessage, plainAnswer, stagedChanges } from "../git/described";
import type { GitWriter } from "../git/write";
import type { Store } from "../store";
import type { Handlers } from "./dispatch";

/** Has the agent of a chat describe changes of its project, without a word in the conversation. */
export class Describing {
  /** Apart from the questions of the user: neither ends the other. */
  private readonly asides: Asides;

  constructor(
    private readonly store: Pick<Store, "project" | "tab">,
    private readonly writer: GitWriter,
    awake: (tabId: string) => Promise<ChatAgent>,
  ) {
    this.asides = new Asides(awake);
  }

  handlers() {
    return {
      chatDescribe: (tabId, what) => this.ask(tabId, what),
      chatDescribeStop: (tabId) => this.asides.stop(tabId),
    } satisfies Partial<Handlers>;
  }

  private async ask(tabId: string, { amends }: Described): Promise<string> {
    const { env, path } = this.store.project(this.store.tab(tabId).projectId);
    const { text } = await this.asides.ask(tabId, async () => ({
      // In its turn: what the user has ticked a moment ago may still be on its way into the index.
      question: askForMessage(await this.writer.run(env, path, () => stagedChanges(env, path, amends))),
      history: [],
    }));
    return plainAnswer(text);
  }
}
