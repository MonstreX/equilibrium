import type { Look } from "@shared/api";
import { t } from "@shared/texts";
import type { ChatItem } from "@shared/types";
import { forWindow } from "./opened";
import { type Loaded, Past } from "./past";

/** Less than in a chat: the user may only leaf through the conversations. */
const FIRST_ITEMS = 300;

interface Open {
  id: string;
  past: Past;
  items: ChatItem[];
}

/** The saved conversation the user looks at. No agent is started for it. There is only one: the window shows no more. */
export class Looks {
  private current: Open | undefined;

  /** `id`: a number the window has made up, so that it can turn away before the conversation has been read. */
  async into(id: string, load: () => Promise<Loaded | null>): Promise<Look> {
    const look: Open = { id, past: new Past(), items: [] };
    this.current = look;
    const loaded = await load();
    if (!loaded) throw new Error(t().conversation.gone);
    look.items = look.past.begin(loaded, FIRST_ITEMS);
    return { items: look.items.map(forWindow), hasEarlier: look.past.isLeft, problem: loaded.problem };
  }

  /** Older messages; none if the user looks at something else by now. */
  async earlier(id: string): Promise<Look> {
    const look = this.current;
    if (look?.id !== id) return { items: [], hasEarlier: false };
    const items = await look.past.show(look);
    return { items: items.map(forWindow), hasEarlier: look.past.isLeft };
  }

  /** As the core has it, with its pictures. */
  itemsOf(id: string): ChatItem[] {
    return this.current?.id === id ? this.current.items : [];
  }

  /** Forgets it: a conversation with its pictures is large. */
  away(id: string): void {
    if (this.current?.id === id) this.current = undefined;
  }
}
