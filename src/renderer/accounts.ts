import { accountOf, accountsOf } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { SwitchHow, SwitchResult } from "@shared/api";
import { distroOf, isWindows, serverOf } from "@shared/env";
import { lastKnowing } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, AppState, ChatTab, EnvId, Project, ProviderId } from "@shared/types";
import type { Worker } from "./choices";
import { ask, bridge, sendShown, useView } from "./state";

/** The system as the user knows it. */
export function envName(env: EnvId): string {
  const server = serverOf(env);
  if (server !== null) {
    const machines = useView.getState().app?.settings.machines ?? [];
    return machines.find(({ id }) => id === server)?.name ?? t().machines.unnamed;
  }
  return distroOf(env) ?? (isWindows(env) ? "Windows" : "Linux");
}

/** Seen at once: the mark at a colour would come only with the answer of the core. */
export function changeSign(id: string, patch: { letters: string } | { color: string }): void {
  const shown = Object.fromEntries(Object.entries(patch).map(([part, value]) => [part, value || undefined]));
  sendShown(
    ({ accounts }) => ({ accounts: accounts.map((one) => (one.id === id ? { ...one, ...shown } : one)) }),
    "updateAccount",
    id,
    patch,
  );
}

interface Agreed {
  stop?: boolean;
  merge?: boolean;
}

async function attempt(projectId: string, change: () => Promise<SwitchResult>): Promise<SwitchResult> {
  useView.setState(({ switching }) => ({ switching: [...switching, projectId] }));
  try {
    return await change();
  } finally {
    useView.setState(({ switching }) => ({ switching: switching.toSpliced(switching.indexOf(projectId), 1) }));
  }
}

function askMerge(account: Account, result: Extract<SwitchResult, { status: "merge" }>): Promise<boolean> {
  const { mergeTitle, mergeOwn, mergeText, mergeLinks, mergeAction } = t().switching;
  const links = result.links.length > 0 ? mergeLinks(result.links.join(", ")) : "";
  // Claude Code keeps conversations by projects, and Codex all together.
  const provider = account.provider as keyof typeof mergeOwn;
  const text = mergeText(account.name, mergeOwn[provider], result.files, links, result.backupDir);
  return ask({ title: mergeTitle[provider], text, action: mergeAction });
}

/** Repeats the change until it is done, and asks about everything that cannot be undone. Returns false on a refusal. */
async function changeAccount(
  account: Account | undefined,
  change: (agreed: Agreed) => Promise<SwitchResult>,
): Promise<boolean> {
  const agreed: Agreed = {};
  while (true) {
    const result = await change(agreed);
    if (result.status === "ok") return true;
    if (result.status === "busy") {
      agreed.stop = await ask({
        title: t().switching.busyTitle,
        text: t().switching.busyText,
        action: t().switching.busyAction,
      });
      if (!agreed.stop) return false;
    } else {
      // Only accounts have conversations to be merged.
      agreed.merge = account !== undefined && (await askMerge(account, result));
      if (!agreed.merge) return false;
    }
  }
}

/** Switches the account of one tab. */
export async function switchAccount(project: Project, account: Account, tabId: string): Promise<void> {
  await changeAccount(account, (agreed) =>
    attempt(project.id, () => bridge.invoke("switchAccount", project.id, account.id, { ...agreed, tabId })),
  );
}

/** Whether the agent has a part of this chat to go on with. */
export function wasIn(tab: ChatTab, provider: ProviderId): boolean {
  const own = [...(tab.before ?? [])].findLast((part) => part.provider === provider);
  return provider === tab.provider || (own !== undefined && lastKnowing(tab.before, provider, own.sessionId) >= 0);
}

/** What another agent gets when it takes the chat over; nothing if it goes on as if it had never stopped. */
export function whatItGets(tab: ChatTab, provider: ProviderId): string {
  const { gets, getsRest } = t().chooser;
  const isBack = tab.due === "unused" && tab.before?.at(-1)?.provider === provider;
  if (provider === tab.provider || isBack) return "";
  return (wasIn(tab, provider) ? getsRest : gets)(aboutAgent(provider).name);
}

/** Asks before a login after which another agent goes on with this chat. */
export function askTakeOver(tab: ChatTab, provider: ProviderId): Promise<boolean> {
  const title = t().chooser.takeOver(aboutAgent(provider).name);
  return ask({ title, text: whatItGets(tab, provider), action: t().session.login });
}

/** Lets another account or agent go on with a chat. Without `how` the user is asked if the agent is at work. */
export async function switchChat(
  project: Project,
  tabId: string,
  { provider, account }: Worker,
  how?: SwitchHow,
): Promise<void> {
  const to = { provider, ...(account ? { accountId: account.id } : {}) };
  await changeAccount(account, (agreed) =>
    attempt(project.id, () => bridge.invoke("chatSwitch", tabId, to, { ...how, ...agreed })),
  );
}

/** Whether an agent can work in a project: under an account there, or without any. */
export const worksIn = (app: Pick<AppState, "accounts" | "projects">, project: Pick<Project, "env">, id: ProviderId) =>
  !aboutAgent(id).profile || accountsOf(app, project, id).length > 0;

/** The account something new starts under: the usual one of the project, or without it the first there is. */
export function startAccount(
  app: AppState,
  project: Pick<Project, "env" | "accounts">,
  provider: ProviderId,
): Account | undefined {
  return accountOf(app, project, provider) ?? accountsOf(app, project, provider)[0];
}

/** Opens a tab under an account; if it is not the usual one of the project, the conversations become common before. */
export async function openUnder(project: Project, account: Account | undefined, open: () => unknown): Promise<void> {
  const { app } = useView.getState();
  const isUsual = !account || (app && accountOf(app, project, account.provider)?.id === account.id);
  const ready =
    isUsual ||
    (await changeAccount(account, ({ merge }) =>
      bridge.invoke("shareAccount", project.id, account.id, merge ? { merge } : {}),
    ));
  if (ready) await open();
}
