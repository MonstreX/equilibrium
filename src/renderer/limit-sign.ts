import { accountOfTab, agentOf } from "@shared/accounts";
import { restingTabs } from "@shared/inactive";
import type { AppState, LimitWindow } from "@shared/types";
import { level, type UsagePart, usageHint, usedNow } from "./limits";

/** Below it a limit is nothing to think of. */
const FROM_PERCENT = 50;

export interface LimitBar {
  id: "five-hours" | "week";
  percent: number;
  level: UsagePart["level"];
}

type Known = Pick<AppState, "accounts" | "projects" | "settings" | "limits" | "tabs">;

/** The accounts under which agents are open, in one project or in all. */
export function openAccounts(app: Known, projectId?: string): string[] {
  const resting = restingTabs(app);
  const tabs = app.tabs.filter((tab) => !resting.has(tab.id) && (!projectId || tab.projectId === projectId));
  const ids = tabs.flatMap((tab) =>
    (tab.kind === "chat" || tab.kind === "terminal") && agentOf(tab) ? (accountOfTab(app, tab)?.id ?? []) : [],
  );
  return [...new Set(ids)].sort();
}

/** The fullest short limit and the fullest long one of these accounts, as soon as one of them is worth a look. */
export function limitBars(app: Known, accountIds: string[], now: number): LimitBar[] {
  let highest = 0;
  const fullest = (id: LimitBar["id"], windows: (LimitWindow | undefined)[]): LimitBar[] => {
    const used = windows.flatMap((window) => (window ? usedNow(window, now) : []));
    if (used.length === 0) return [];
    const percent = Math.min(100, Math.max(...used));
    highest = Math.max(highest, percent);
    return [{ id, percent: Math.round(percent), level: level(percent) }];
  };
  const limits = accountIds.map((id) => app.limits[id]);
  const bars = [
    ...fullest(
      "five-hours",
      limits.map((one) => one?.fiveHour),
    ),
    ...fullest(
      "week",
      limits.map((one) => one?.weekly),
    ),
  ];
  return highest >= FROM_PERCENT ? bars : [];
}

/** All numbers behind the bars, by accounts. */
export const limitsHint = (app: Known, accountIds: string[]): string =>
  accountIds
    .filter((id) => app.limits[id])
    .map((id) => usageHint(app.accounts.find((account) => account.id === id)?.name, app.limits[id], undefined))
    .join("\n\n");
