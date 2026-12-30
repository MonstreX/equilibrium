import { accountFor } from "@shared/accounts";
import { aboutAgent, FIRST_AGENT } from "@shared/agents";
import { type PastUse, withChoice, withPast } from "@shared/session-choice";
import type { ProviderId, Tab } from "@shared/types";
import type { Store } from "../store";

/** The window offers what the user chose last: for new sessions of a project, and for each conversation. */

interface Held {
  provider: ProviderId;
  sessionId?: string;
}

/** The conversations of a tab. In a terminal the user may have started another agent than the one of the tab. */
function heldIn(tab: Tab): Held[] {
  if (tab.kind === "chat") return [tab];
  if (tab.kind !== "terminal") return [];
  const { agent, running } = tab;
  return [...(agent ? [agent] : []), ...(running ? [{ ...running, provider: running.provider ?? FIRST_AGENT }] : [])];
}

const viewOf = (tab: Tab) => (tab.kind === "chat" ? "chat" : "terminal");

/** The tab has been opened for a new session. */
export function rememberChoice(store: Store, tab: Tab): void {
  const [held] = heldIn(tab);
  if (!held || (tab.kind !== "chat" && tab.kind !== "terminal")) return;
  const project = store.project(tab.projectId);
  const account = accountFor(store.state, tab, held.provider);
  // It has been opened only for the first login.
  if (!account && aboutAgent(held.provider).profile) return;
  const choice = { provider: held.provider, ...(account ? { accountId: account.id } : {}), view: viewOf(tab) } as const;
  store.update(() => {
    project.recent = withChoice(project.recent ?? [], choice);
  });
}

/** The tabs go away, and their conversations can be gone on with later. */
export function rememberPast(store: Store, tabs: Tab[]): void {
  const uses = tabs.flatMap((tab) =>
    heldIn(tab).flatMap(({ provider, sessionId }): PastUse[] => {
      if (!sessionId || (tab.kind !== "chat" && tab.kind !== "terminal")) return [];
      const account = accountFor(store.state, tab, provider);
      return [{ sessionId, ...(account ? { accountId: account.id } : {}), view: viewOf(tab) }];
    }),
  );
  if (uses.length === 0) return;
  store.update((state) => {
    state.pastUses = withPast(state.pastUses, uses);
  });
}
