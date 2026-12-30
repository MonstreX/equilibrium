import { randomBytes } from "node:crypto";
import type { ChatItem } from "@shared/types";
import type { ChatProvider } from "./agent";
import type { Loaded } from "./past";

/**
 * What was said with other agents goes to the next one inside of a message of the user, behind their own words: agents
 * take the beginning of a message for a title or a command. The number of the marks keeps a text that only looks like
 * them from being taken for one, and names the place in the file of the agent where its new part begins (ADR-0014).
 */
const NAME = "earlier_conversation";
const WRAPPED = new RegExp(`(?:^|\\n\\n)<${NAME}_([0-9a-f]{8})>\\n([\\s\\S]*)\\n</${NAME}_\\1>\\s*$`);
/** Titles are cut, and some agents put them into one line. */
const BEGUN = new RegExp(`\\s*<${NAME}_[0-9a-f]{0,8}[\\s\\S]*$`);
/** The cut may go through the name of the mark. */
const CUT = /\s+<([a-z_]*)(?:…|\.\.\.)$/;

export const newMark = (): string => randomBytes(4).toString("hex");

export const wrapped = (text: string, mark: string, history: string): string =>
  `${text}${text ? "\n\n" : ""}<${NAME}_${mark}>\n${history.trim()}\n</${NAME}_${mark}>`;

/** For titles and the search: only the words of the user. */
export const withoutHistory = (text: string): string =>
  text
    .replace(WRAPPED, "")
    .replace(BEGUN, "")
    .replace(CUT, (all, name: string) => (`${NAME}_`.startsWith(name) ? "" : all));

/** As the user has written it; what the app has added stands beside it. */
export function unwrapped(item: ChatItem): ChatItem {
  if (item.type !== "user") return item;
  const [all, mark, handed] = item.text.match(WRAPPED) ?? [];
  return all === undefined ? item : { ...item, text: item.text.slice(0, -all.length), mark, handed };
}

/** The same for a saved conversation with all that was before. */
function unwrappedAll(loaded: Loaded): Loaded {
  const { items, earlier } = loaded;
  const more = earlier && (async () => unwrappedAll(await earlier()));
  return { ...loaded, items: items.map(unwrapped), ...(more ? { earlier: more } : {}) };
}

/** A saved conversation without the history of others in the words of the user. */
export async function loadSaved(
  provider: Pick<ChatProvider, "load">,
  ...asked: Parameters<ChatProvider["load"]>
): Promise<Loaded | null> {
  const loaded = await provider.load(...asked);
  return loaded && unwrappedAll(loaded);
}
