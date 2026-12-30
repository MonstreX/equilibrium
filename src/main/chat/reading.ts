import { accountsOf } from "@shared/accounts";
import { isQueued } from "@shared/chat";
import { type Chain, type ChatPart, withChains } from "@shared/session-choice";
import type { Account, AppState, ChatTab, Project, ProviderId, Tab } from "@shared/types";
import type { Store } from "../store";
import type { ChatProvider } from "./agent";
import { recall } from "./carried";
import { beginAgain, loadParts, lostId, partOf, partsOf, savedParts, usedParts, withDivider } from "./chain";
import { loadSaved } from "./earlier";
import { withoutNeeds, withTasks } from "./kept";
import type { Chat } from "./opened";
import { type Loaded, lostNote, withProblem } from "./past";
import type { Shown } from "./shown";

/** The folders of all accounts that may have gone on with a conversation. */
export const profilesOf = (
  state: Pick<AppState, "accounts" | "projects">,
  project: Pick<Project, "env">,
  provider: ProviderId,
): (string | null)[] => [...new Set([null, ...accountsOf(state, project, provider).map(({ dir }) => dir)])];

type ProviderOf = (id: ProviderId) => ChatProvider;

async function loadPart(
  store: Pick<Store, "state" | "project">,
  { projectId, before }: ChatTab,
  providerOf: ProviderOf,
  { provider, sessionId }: ChatPart,
): Promise<Loaded | null> {
  if (!sessionId) return null;
  const { env, path } = store.project(projectId);
  // In a chat of one agent it tells itself what is missing when it goes on.
  const profiles = before && profilesOf(store.state, { env }, provider);
  return loadSaved(providerOf(provider), env, path, sessionId, profiles);
}

/** In a chat of one agent it says itself that it cannot, and begins anew. */
const canGoOn = ({ before }: ChatTab, found: Loaded | null): boolean => found !== null && !(before && found.isOver);

interface Desk {
  store: Store;
  shown: Shown;
  providers: ProviderOf;
}

/** Looks for the conversation the present agent is to go on with, and shows what that changes. */
export async function findPresent(
  { store, shown, providers }: Desk,
  tab: ChatTab,
  chat: Chat,
  account: Account | undefined,
): Promise<void> {
  const read = await loadPart(store, tab, () => chat.provider, partOf(tab));
  const found = withProblem(read);
  chat.saved = canGoOn(tab, found);
  // An agent that gives the numbers itself has had this conversation, and so has one that was in the chat before.
  const wasHere = tab.before
    ? usedParts(tab).some(({ sessionId }) => sessionId === tab.sessionId)
    : chat.provider.givesNumber;
  if (!chat.saved && wasHere) shown.setItem(tab.id, chat, lostNote());
  if (!chat.saved && tab.before) {
    store.update(() => beginAgain(tab));
    return shown.setItems(tab.id, chat, withDivider(tab, chat.items, tab.accountId ? account?.name : undefined));
  }
  if (!found?.items.length) return;
  // When the chat was opened, this part could not be read, and now it can.
  const wasLost = read?.items.length !== 0 && chat.items.some(({ id }) => id === lostId(tab.before?.length ?? 0));
  // Otherwise there was nothing to show but the messages for this agent.
  if (!wasLost && !chat.items.every(isQueued)) return;
  const all = wasLost ? ((await readChat(store, tab, providers)).loaded ?? found) : found;
  const items = withTasks(withoutNeeds(chat.past.begin(all)), tab);
  shown.setItems(tab.id, chat, [...items, ...chat.items.filter(isQueued)]);
  recall(store, tab, chat.items);
  shown.setInfo(tab.id, chat, { hasEarlier: chat.past.isLeft });
}

/** All that was said in a chat, also with the agents before. `isSaved`: the present one has a file of its part. */
export async function readChat(
  store: Pick<Store, "state" | "project">,
  tab: ChatTab,
  providerOf: ProviderOf,
): Promise<{ loaded: Loaded | null; isSaved: boolean }> {
  let isSaved = false;
  const load = async (part: ChatPart) => {
    const isPresent = part.sessionId === tab.sessionId;
    try {
      const saved = await loadPart(store, tab, providerOf, part);
      if (isPresent) isSaved = canGoOn(tab, saved);
      return saved;
    } catch (error) {
      if (!isPresent || !tab.before) throw error;
      // The others can be shown all the same, and one of them can go on. This one is asked again when it starts.
      return { items: [], problem: (error as Error).message };
    }
  };
  if (!tab.before) return { loaded: withProblem(await load(tab)), isSaved };
  const nameOf = (id?: string) => store.state.accounts.find((account) => account.id === id)?.name;
  return { loaded: await loadParts(partsOf(tab), load, nameOf), isSaved };
}

/** What was said before in the chats that go away, with other agents. */
export function rememberChains(store: Store, tabs: Tab[]): void {
  const chains = tabs.flatMap((tab): Chain[] => {
    const parts = tab.kind === "chat" ? savedParts(tab) : [];
    const { sessionId, mark, first, due } = parts.at(-1) ?? {};
    return sessionId && parts.length > 1 ? [{ sessionId, mark, first, due, before: parts.slice(0, -1) }] : [];
  });
  if (chains.length === 0) return;
  store.update((state) => {
    state.chains = withChains(state.chains, chains);
  });
}

/** What a tab needs to show the whole chat again. */
export function chainOf({ state }: Pick<Store, "state">, sessionId: string | undefined): Partial<ChatTab> {
  const { before, mark, first, due } = state.chains.find((one) => one.sessionId === sessionId) ?? {};
  return before ? { before, mark, first, due } : {};
}
