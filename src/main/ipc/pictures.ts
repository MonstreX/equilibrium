import { randomBytes } from "node:crypto";
import { dataUrlOf, namedPictures, type PictureAsk, SHOW_SERVER, shownCopy, shownNote } from "@shared/pictures";
import type { ChatItem, ChatTab, Project } from "@shared/types";
import type { ToolServer } from "../chat/agent";
import { partsOf } from "../chat/chain";
import type { Copies, Turn } from "../chat/copies";
import { createShowServer } from "../chat/show-tools";
import { readContent } from "../files/browse";
import type { Store } from "../store";
import type { BrowserDesk } from "./browser";

/** Where the files of a conversation are, and under which numbers its copies. */
export interface PicturePlace extends Pick<Project, "env" | "path"> {
  sessions: string[];
}

const tellFailure = (error: Error) => console.error(`Copies of pictures: ${error.message}`);

/** What an item says, whatever its number is. */
const wordsOf = (item: ChatItem): unknown =>
  item.type === "text" ? item.text : item.type === "tool" ? item.input : item.id;

/** Under which name the copy of a picture is kept. */
const nameOf = (item: ChatItem, path: string) => shownCopy(item) ?? JSON.stringify([item.id, path]);
const rowOf = (item: ChatItem, path: string) => JSON.stringify([wordsOf(item), path]);

/** Its place among the same words, for an agent that gives other numbers after a restart. */
function turnOf(items: ChatItem[], item: ChatItem, path: string): Turn {
  const words = rowOf(item, path);
  const later = items.slice(items.indexOf(item) + 1);
  const same = later.filter((one) => namedPictures(one).includes(path) && rowOf(one, path) === words);
  return { words, fromEnd: same.length };
}

/** The pictures of the chats: those of results, those of files with their copies, and the tools to show something. */
export class PictureDesk {
  /** What was said is kept one after another: the order tells the same words apart. */
  private keeping: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: Store,
    private readonly copies: Copies,
    private readonly lender: Pick<BrowserDesk, "lend">,
  ) {}

  /** The tools for the agent of a chat, unless the user does not want them. */
  accessFor(tabId: string): ToolServer | undefined {
    if (!this.store.state.settings.agentShows) return undefined;
    return this.lender.lend(tabId, SHOW_SERVER, () =>
      createShowServer({ picture: (path) => this.show(tabId, path), page: () => this.page() }),
    );
  }

  /** An agent has said or done something just now: what it names is kept as it is at this moment. */
  async said(tabId: string, item: ChatItem): Promise<void> {
    const paths = namedPictures(item);
    if (paths.length === 0) return;
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "chat") return;
    const place = this.placeOf(tab);
    const [present] = place.sessions;
    if (!present) return;
    const done = this.keeping.then(async () => {
      for (const path of paths) {
        const picture = await this.read(place, path).catch(() => null);
        await this.copies.keepLast(present, nameOf(item, path), rowOf(item, path), picture).catch(tellFailure);
      }
    });
    this.keeping = done;
    await done;
  }

  /** `null`: there is no such picture, or not any more. */
  async picture(place: PicturePlace, items: ChatItem[], ask: PictureAsk): Promise<string | null> {
    const item = items.find(({ id }) => id === ask.item);
    if (!item) return null;
    if ("index" in ask) {
      const image = item.type === "tool" ? item.images?.[ask.index] : undefined;
      return image ? dataUrlOf(image) : null;
    }
    await this.keeping;
    const name = nameOf(item, ask.path);
    const kept =
      (await this.copies.find(place.sessions, name)) ??
      (await this.copies.findTurn(place.sessions, turnOf(items, item, ask.path)));
    if (kept) return kept;
    const picture = await this.read(place, ask.path).catch(() => null);
    if (picture) await this.keep(place, name, picture);
    return picture;
  }

  placeOf(tab: ChatTab): PicturePlace {
    const { env, path } = this.store.project(tab.projectId);
    // The present conversation first.
    const sessions = partsOf(tab).flatMap(({ sessionId }) => sessionId ?? []);
    return { env, path, sessions: sessions.reverse() };
  }

  async forget(sessionId: string): Promise<void> {
    await this.copies.forget(sessionId).catch(tellFailure);
  }

  /** An agent that runs already keeps the tools when the user does not want them any more. */
  private checkWanted(): void {
    if (!this.store.state.settings.agentShows)
      throw new Error("The user has turned this off in the settings of the app.");
  }

  private page(): string {
    this.checkWanted();
    return "The user sees it.";
  }

  private async show(tabId: string, path: string): Promise<string> {
    this.checkWanted();
    const tab = this.store.tab(tabId);
    if (tab.kind !== "chat") throw new Error("This is no chat any more.");
    const place = this.placeOf(tab);
    const picture = await this.read(place, path);
    if (!picture) throw new Error("This file is no picture the chat can show, or it is larger than 30 MB.");
    const copy = randomBytes(8).toString("hex");
    await this.keep(place, copy, picture);
    return shownNote(copy);
  }

  /** `null` if the file is no picture. */
  private async read({ env, path }: PicturePlace, file: string): Promise<string | null> {
    const content = await readContent(env, path, file);
    return (content.kind === "image" && content.dataUrl) || null;
  }

  /** Without a copy the picture is still shown from its file, so a full disk is no reason to fail. */
  private async keep({ sessions: [present] }: PicturePlace, name: string, picture: string): Promise<void> {
    if (present) await this.copies.keep(present, name, picture).catch(tellFailure);
  }
}
