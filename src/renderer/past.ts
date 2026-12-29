import { accountFor, canSwitch } from "@shared/accounts";
import type { Api } from "@shared/api";
import { t } from "@shared/texts";
import type { Account, Project, ProviderId, Tab } from "@shared/types";
import { openUnder, startAccount, switchAccount } from "./accounts";
import { draftOf, isUnused, returnToDraft, saveDrafts } from "./chat/store";
import { bridge, useView } from "./state";

export type PastChat = Parameters<Api["openChat"]>[1] & { provider: ProviderId };

/** The conversation takes the place of the one in the chat that has asked for it, as `/resume` does in a terminal. */
async function changeIn(from: string, projectId: string, chat: PastChat): Promise<Tab> {
  const before = useView.getState().app?.tabs ?? [];
  // The text that has not been sent goes along with the tab; only this window knows the pictures.
  saveDrafts();
  const { images } = draftOf(from);
  const tab = await bridge.invoke("openChat", projectId, { ...chat, insteadOf: from });
  if (tab.id === from) return tab;
  if (!before.some(({ id }) => id === tab.id)) {
    if (images.length > 0) returnToDraft(tab.id, { text: "", images });
  } else if (isUnused(from)) {
    // The conversation was open in another tab, which is shown now.
    await bridge.invoke("closeTab", from);
  }
  return tab;
}

const open = (projectId: string, chat: PastChat, from: string | undefined): Promise<Tab> =>
  from ? changeIn(from, projectId, chat) : bridge.invoke("openChat", projectId, chat);

/** Goes on with a conversation: in the chat `from`, under its account, or in one of its own as new chats start. */
export async function goOn(project: Project, chat: PastChat, from?: string): Promise<void> {
  const { app } = useView.getState();
  if (from || !app) return void (await open(project.id, chat, from));
  const account = startAccount(app, project, chat.provider);
  await openUnder(project, account, () => open(project.id, { ...chat, accountId: account?.id }, undefined));
}

/** Goes on with it under this account. All accounts have the same conversations of a project, so nothing is copied. */
export async function goOnUnder(project: Project, account: Account, chat: PastChat, from?: string): Promise<void> {
  await openUnder(project, account, async () => {
    const tab = await open(project.id, { ...chat, accountId: account.id }, from);
    const { app } = useView.getState();
    if (!app || (tab.kind !== "chat" && tab.kind !== "terminal")) return;
    // It was open already, under another account.
    if (accountFor(app, tab, chat.provider)?.id === account.id) return;
    if (!canSwitch(tab, project.id, chat.provider)) throw new Error(t().past.cannotSwitch(tab.title));
    await switchAccount(project, account, tab.id);
  });
}
