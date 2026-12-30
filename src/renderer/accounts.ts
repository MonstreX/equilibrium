import { accountOf, accountsOf } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { SwitchHow, SwitchResult } from "@shared/api";
import { distroOf, isWindows } from "@shared/env";
import { t } from "@shared/texts";
import type { Account, AppState, EnvId, Project, ProviderId } from "@shared/types";
import { ask, bridge, useView } from "./state";

export function envName(env: EnvId): string {
  return distroOf(env) ?? (isWindows(env) ? "Windows" : "Linux");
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

/** Repeats the change until it is done, and asks about everything that cannot be undone. Returns false on a refusal. */
async function changeAccount(account: Account, change: (agreed: Agreed) => Promise<SwitchResult>): Promise<boolean> {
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
      const { mergeTitle, mergeOwn, mergeText, mergeLinks } = t().switching;
      const links = result.links.length > 0 ? mergeLinks(result.links.join(", ")) : "";
      // Claude Code keeps conversations by projects, and Codex all together.
      const provider = account.provider as keyof typeof mergeOwn;
      const own = mergeOwn[provider];
      agreed.merge = await ask({
        title: mergeTitle[provider],
        text: mergeText(account.name, own, result.files, links, result.backupDir),
        action: t().switching.mergeAction,
      });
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

/** Lets another account go on with a chat. Without `how` the user is asked if the agent is at work. */
export async function switchChat(project: Project, tabId: string, account: Account, how?: SwitchHow): Promise<void> {
  const to = { provider: account.provider, accountId: account.id };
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
