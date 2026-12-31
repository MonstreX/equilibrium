import { accountFor, agentOf, canSwitch } from "@shared/accounts";
import type { OpenChat, SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, Project, ProviderId, Tab } from "@shared/types";
import { openUnder, startAccount, switchAccount, switchChat } from "./accounts";
import { draftOf, isUnused, returnToDraft, saveDrafts } from "./chat/store";
import { isOnServer } from "./machines";
import { bridge, useView } from "./state";

export type PastChat = Omit<OpenChat, "insteadOf"> & { provider: ProviderId };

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

/** Shows the tab a conversation is open in. An unused chat that has asked for the conversation is not needed any more. */
export async function showOpenTab({ id, projectId }: Tab, from?: string): Promise<void> {
  await bridge.invoke("setActiveTab", projectId, id);
  if (from && from !== id && isUnused(from)) await bridge.invoke("closeTab", from);
}

/** Shows the tab of the project in which the agent has a conversation, or all it had there if that is not one tab. */
export async function openOwn(projectId: string, provider: ProviderId): Promise<void> {
  const { app } = useView.getState();
  const isTalk = (tab: Tab) => agentOf(tab) === provider && (tab.kind !== "chat" || tab.sessionId !== undefined);
  const [tab, ...more] = app?.tabs.filter((one) => one.projectId === projectId && isTalk(one)) ?? [];
  if (tab && more.length === 0) await showOpenTab(tab);
  else if (isOnServer(projectId)) throw new Error(t().machines.notThere);
  else useView.setState({ session: { page: "continue", projectId, provider } });
}

interface Way {
  /** The chat whose place the conversation takes. */
  from?: string;
  /** Without it a chat. */
  view?: SessionView;
}

function open(projectId: string, chat: PastChat, { from, view }: Way): Promise<Tab> {
  if (from) return changeIn(from, projectId, chat);
  if (view !== "terminal") return bridge.invoke("openChat", projectId, chat);
  const { provider, ...conversation } = chat;
  return bridge.invoke("openTerminal", projectId, { agent: provider, ...conversation });
}

/** Goes on with a conversation: in the chat `from`, under its account, or in a tab of its own as new ones start. */
export async function goOn(project: Project, chat: PastChat, way: Way): Promise<void> {
  const { app } = useView.getState();
  if (way.from || !app) return void (await open(project.id, chat, way));
  const account = startAccount(app, project, chat.provider);
  await openUnder(project, account, () => open(project.id, { ...chat, accountId: account?.id }, way));
}

/** Goes on with it under this account. All accounts have the same conversations of a project, so nothing is copied. */
export async function goOnUnder(project: Project, account: Account, chat: PastChat, way: Way = {}): Promise<void> {
  await openUnder(project, account, async () => {
    const tab = await open(project.id, { ...chat, accountId: account.id }, way);
    const { app } = useView.getState();
    if (!app || (tab.kind !== "chat" && tab.kind !== "terminal")) return;
    // It was open already, under another account.
    if (accountFor(app, tab, chat.provider)?.id === account.id) return;
    if (!canSwitch(tab, project.id, chat.provider)) throw new Error(t().past.cannotSwitch(tab.title));
    await (tab.kind === "chat"
      ? switchChat(project, tab.id, { provider: chat.provider, account }, { later: true })
      : switchAccount(project, account, tab.id));
  });
}
