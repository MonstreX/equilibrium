import type { Chats } from "../chat/chats";
import type { Listed } from "../chat/listed";
import type { Texts } from "../chat/texts";
import { conversationsKey } from "../env/folders";
import type { Store } from "../store";
import type { Handlers } from "./dispatch";
import { isAwake, type Searches } from "./searches";

export interface TextParts {
  store: Store;
  chats: Pick<Chats, "provider">;
  listed: Listed;
  texts: Pick<Texts, "read" | "find" | "keep" | "remove" | "size" | "clear">;
  searches: Searches;
}

/** The list of conversations and their files do not depend on the index. What it still has goes with the next list. */
export async function forget(change: Promise<void>): Promise<void> {
  await change.catch((error: Error) => console.error(`The index of texts: ${error.message}`));
}

/** The search in what was said. Its index follows the list of conversations and is read only while the window asks. */
export function textHandlers({ store, listed, texts, searches }: TextParts) {
  const isWanted = () => store.state.settings.searchTexts;
  return {
    readTexts: async (where, provider, isAnew = false) => {
      const project = "env" in where ? undefined : store.project(where.projectId);
      const env = "env" in where ? where.env : store.project(where.projectId).env;
      return searches.run(env, async (signal) => {
        if (!isWanted()) return { left: 0, total: 0 };
        if (!(await isAwake(env))) return { left: 0, total: 0, isStopped: true };
        const place = project && (await conversationsKey(env, project.path).catch(() => undefined));
        const sessions = listed.of({ env, provider, path: project?.path, place });
        // Asked again: a reading after the user has switched it off would make the index again.
        if (!isWanted()) return { left: 0, total: 0 };
        return texts.read(sessions, provider, signal, isAnew);
      });
    },
    findTexts: async (query) => (isWanted() ? texts.find(query) : []),
    textsSize: () => texts.size(),
    clearTexts: () => texts.clear(),
  } satisfies Partial<Handlers>;
}
