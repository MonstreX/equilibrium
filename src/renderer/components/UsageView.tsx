import { accountOf, accountOfTab, agentOf } from "@shared/accounts";
import { usualAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, AppState, ProviderId, Settings, Tab } from "@shared/types";
import { useEffect, useState } from "react";
import { isOld, limitName, usageHint, usageParts } from "../limits";
import { useSettings, useView } from "../state";
import { ProviderIcon } from "./ProviderIcon";

/** Limits grow old and are reset while nothing else changes. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

type UsageLook = "mini" | "row" | "line" | "status";

interface Props {
  accountId: string | undefined;
  /** 0–100, of the agent in the tab. */
  context?: number;
  /**
   * `mini` has only the bars, for the label of a tab. `row` and `line` put them side by side, `row` after the sign of the
   * provider. `status` has a place for the names of the parts as well, see `chatLimits`.
   */
  look?: UsageLook;
  /** Of the agent in the tab, if its account is not known. */
  provider?: ProviderId;
}

/** Bars in a fixed order: five hours, week, context. What they mean and when they are reset is in the hint. */
export function UsageView({ accountId, context, look, provider }: Props) {
  const account = useView((view) => view.app?.accounts.find(({ id }) => id === accountId));
  const limits = useView((view) => (accountId ? view.app?.limits[accountId] : undefined));
  const now = useNow();
  const { chatLimits } = useSettings();
  const parts = usageParts(limits, context, now);
  const sign = look === "row" ? (account?.provider ?? provider) : undefined;
  if (parts.length === 0 && !sign) return null;
  const hint = usageHint(account?.name, limits, context);
  const old = limits !== undefined && isOld(limits, now);
  const names = {
    "five-hours": limitName("fiveHours", limits?.fiveHour?.minutes),
    week: limitName("week", limits?.weekly?.minutes),
    context: t().usage.context,
  };
  const hasBars = look !== "status" || chatLimits !== "numbers";
  const hasNames = look === "status" && chatLimits === "words";
  return (
    <span
      className={`usage${look ? ` usage--${look}` : ""}`}
      title={hint}
      role="img"
      aria-label={hint}
      // The label of a tab is read as its name; the same numbers are in the card of the project.
      aria-hidden={look === "mini" || undefined}
    >
      {sign && <ProviderIcon provider={sign} />}
      {parts.map(({ id, percent, level }) => (
        <span
          key={id}
          className={`usage__part usage__part--${id}${old && id !== "context" ? " usage__part--old" : ""}`}
        >
          {hasNames && <span className="usage__name">{names[id]}</span>}
          {hasBars && (
            <span className="usage__track">
              <span className="usage__fill" style={{ inlineSize: `${percent}%` }} />
            </span>
          )}
          {look !== "mini" && <span className={`usage__percent usage__percent--${level}`}>{percent}%</span>}
        </span>
      ))}
    </span>
  );
}

const PLACES = { row: "usageInProjects", mini: "usageInTabs", line: "usageInChat", status: "usageInChat" } as const;

/** Those of the open tab stand in the status bar or, if the user wants it or has hidden that bar, in the chat. */
export function isWanted(look: UsageLook, settings: Settings): boolean {
  const isInChat = settings.chatLimits === "chat" || !settings.statusBar;
  if (look === "line" && !isInChat) return false;
  if (look === "status" && isInChat) return false;
  return settings[PLACES[look]];
}

/** The account a tab works under. A file works under none; the card of its project then shows the usual one. */
function accountIn(app: AppState | null, tab: Tab, inCard: boolean): Account | undefined {
  if (!app) return undefined;
  if (tab.kind === "terminal" || tab.kind === "chat") return accountOfTab(app, tab);
  const project = app.projects.find(({ id }) => id === tab.projectId);
  return inCard && project ? accountOf(app, project, usualAgent(project, app.settings)) : undefined;
}

/** The agent the card of a project names for its active tab. */
export const useAgentOfTab = (tab: Tab): ProviderId | undefined =>
  useView(({ app }) => accountIn(app, tab, true)?.provider ?? agentOf(tab));

/** The limits of the account a tab works under and the context of its agent, if the user wants them here. */
export function TabUsage({ tab, look }: { tab: Tab; look: UsageLook }) {
  const accountId = useView(({ app }) => accountIn(app, tab, look === "row")?.id);
  const settings = useSettings();
  if (!isWanted(look, settings)) return null;
  const shown = { accountId, look };
  if (tab.kind !== "terminal" && tab.kind !== "chat") return look === "row" ? <UsageView {...shown} /> : null;
  return <UsageView {...shown} context={tab.context} provider={agentOf(tab)} />;
}
