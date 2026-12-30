import { randomUUID } from "node:crypto";
import { timed } from "@shared/chat";
import { t } from "@shared/texts";
import type { ChatItem } from "@shared/types";

/** A saved conversation from its end back to some place. `earlier` reads what is before it, if there is anything. */
export interface Loaded {
  items: ChatItem[];
  /** The words of the agent about what was said before, if the conversation was compacted there. */
  summary?: string;
  /** `earlier` has messages that the summary says nothing about. */
  hasGap?: boolean;
  /** Why the newest messages may be missing. */
  problem?: string;
  /** The agent can neither tell it nor go on with it. */
  isOver?: boolean;
  earlier?(): Promise<Loaded>;
}

/** If there is nothing to show of a conversation that goes on, the reason stands in its place. */
export function withProblem(loaded: Loaded | null): Loaded | null {
  if (!loaded?.problem || loaded.items.length > 0) return loaded;
  return { ...loaded, items: [{ id: randomUUID(), type: "notice", level: "info", text: loaded.problem }] };
}

/** The agent does not know the conversation of the tab any more. */
export const lostNote = (): ChatItem => ({
  ...{ id: randomUUID(), type: "notice", level: "error", text: t().agents.beginsNew },
});

/** So much is shown when a conversation is opened, */
export const FIRST_ITEMS = 1500;
/** and so much is added at a time. */
export const MORE_ITEMS = 500;

/** The older part of a conversation, which the window gets only when the user wants to see it. */
export class Past {
  /** Has been read, but is not shown yet. */
  private hidden: ChatItem[] = [];
  private earlier: Loaded["earlier"];
  /** Of the time before what was shown first. */
  summary: string | undefined;
  private reading: Promise<ChatItem[]> | undefined;

  get isLeft(): boolean {
    return this.hidden.length > 0 || this.earlier !== undefined;
  }

  /** Returns the newest items of the conversation and keeps the others. */
  begin({ items, earlier, summary }: Loaded, first = FIRST_ITEMS): ChatItem[] {
    this.hidden = items.slice(0, -first);
    this.earlier = earlier;
    this.summary = summary;
    return items.slice(-first);
  }

  clear(): void {
    this.begin({ items: [] });
  }

  /** An agent may tell the whole conversation again when it starts. Returns whether the item is one of the hidden. */
  takes(item: ChatItem): boolean {
    const index = this.hidden.findIndex(({ id }) => id === item.id);
    if (index >= 0) this.hidden[index] = timed(this.hidden, item, undefined);
    return index >= 0;
  }

  /** Puts the next part in front of what is shown and returns it. It is empty only if nothing is left. */
  show(chat: { items: ChatItem[] }): Promise<ChatItem[]> {
    this.reading ??= this.next(chat).finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private async next(chat: { items: ChatItem[] }): Promise<ChatItem[]> {
    while (this.isLeft) {
      if (this.hidden.length === 0) await this.read();
      // Some messages stay in the conversation when it is compacted, so both parts have them.
      const known = new Set(chat.items.map(({ id }) => id));
      const part = this.hidden.slice(-MORE_ITEMS).filter(({ id }) => !known.has(id));
      this.hidden = this.hidden.slice(0, -MORE_ITEMS);
      if (part.length === 0) continue;
      chat.items = [...part, ...chat.items];
      return part;
    }
    return [];
  }

  private async read(): Promise<void> {
    const { earlier } = this;
    const loaded = await earlier?.();
    // The conversation has begun anew meanwhile.
    if (this.earlier !== earlier) return;
    this.hidden = loaded?.items ?? [];
    this.earlier = loaded?.earlier;
  }
}
