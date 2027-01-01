import { fileLink } from "./file-links";
import type { ChatImage, ChatItem } from "./types";

/** Pictures and pages in a chat, see ADR-0019. */

type ToolItem = Extract<ChatItem, { type: "tool" }>;

/** As high as a page is without its own wish, and how high it may be; a longer one scrolls. */
export const PAGE_HEIGHT = { usual: 400, least: 80, most: 1000 };

/** Name of the server whose tools show something in the chat. */
export const SHOW_SERVER = "ade-chat";

/** Agents put the names of a server and its tool together in their own ways: `mcp__ade-chat__show_page`, `ade-chat_show_page`. */
const SHOWS = new RegExp(`(?:^|\\W|_)${SHOW_SERVER}[_:./ ]+show_(picture|page)$`);

/** Which of the tools the action is, if it is one of them. */
export const showTool = ({ name }: Pick<ToolItem, "name">): "picture" | "page" | undefined =>
  name.match(SHOWS)?.[1] as "picture" | "page" | undefined;

/** What the item itself shows in the place of a card. One that has failed stays a card with the reason. */
export const shownBy = (item: ChatItem): "picture" | "page" | undefined =>
  item.type === "tool" && item.status === "done" ? showTool(item) : undefined;

/** Which picture of an item is meant: one the action has given back, or a file the item names. */
export type PictureAsk = { item: string; index: number } | { item: string; path: string };

export const dataUrlOf = ({ mediaType, base64 }: ChatImage): string => `data:${mediaType};base64,${base64}`;

const PICTURE_FILE = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i;
/** `![words](file.png)`, `![words](<a file.png> "title")`. Words may have brackets, and names parentheses, if they are in pairs. */
const IN_TEXT = /!\[(?:[^[\]]|\[[^[\]]*\])*\]\(\s*(?:<([^>\n]+)>|((?:[^\s()]|\([^\s()]*\))+))/g;

/** The file a picture of a formatted text is in, or `null` if it is not a file. */
export const pictureFile = (href: string): string | null => fileLink(href, "")?.path ?? null;

/** The files with pictures that an item names and that are to be seen with it. */
export function namedPictures(item: ChatItem): string[] {
  if (item.type === "text" && !item.streaming) {
    const files = [...item.text.matchAll(IN_TEXT)].map(([, quoted, plain]) => pictureFile(quoted ?? plain));
    return [...new Set(files.filter((file) => file !== null))];
  }
  if (item.type !== "tool" || item.status !== "done") return [];
  // Some agents tell only which picture they have looked at.
  const path = item.name === "Read" && !item.images && !item.pictures ? item.input.file_path : undefined;
  return typeof path === "string" && PICTURE_FILE.test(path) ? [path] : [];
}

const COPY = /\[picture ([0-9a-f]{16})\]/;

/** What `show_picture` answers. The number of the copy goes into the conversation of the agent and is found there again. */
export const shownNote = (copy: string): string => `The user sees it. [picture ${copy}]`;
export const shownCopy = (item: ChatItem): string | undefined =>
  shownBy(item) === "picture" && item.type === "tool" ? item.result?.match(COPY)?.[1] : undefined;
