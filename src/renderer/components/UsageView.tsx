import { accountOf, accountOfTab, agentOf } from "@shared/accounts";
import { usualAgent } from "@shared/agents";
import type { ProviderId, Tab } from "@shared/types";
import { useEffect, useState } from "react";
import { isOld, usageHint, usageParts } from "../limits";
import { send, useSettings, useView } from "../state";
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

interface Props {
  accountId: string | undefined;
  /** 0–100, of the agent in the tab. */
  context?: number;
  /**
   * `mini` has only the bars, for the label of a tab. `row` and `line` put them side by side, `row` after the sign of the
   * provider.
   */
  look?: "mini" | "row" | "line";
  /** Of the agent in the tab, if its account is not known. */
  provider?: ProviderId;
  /** The user does not want the bars here: only the sign of the provider and the name of the account stay. */
  withoutBars?: boolean;
}

/** Bars in a fixed order: five hours, week, context. What they mean and when they are reset is in the hint. */
export function UsageView({ accountId, context, look, provider, withoutBars }: Props) {
  const account = useView((view) => view.app?.accounts.find(({ id }) => id === accountId));
  const limits = useView((view) => (accountId ? view.app?.limits[accountId] : undefined));
  const now = useNow();
  const parts = withoutBars ? [] : usageParts(limits, context, now);
  const sign = look === "row" ? (account?.provider ?? provider) : undefined;
  if (parts.length === 0 && !sign) return null;
  const hint = withoutBars ? usageHint(account?.name, undefined, undefined) : usageHint(account?.name, limits, context);
  const old = limits !== undefined && isOld(limits, now);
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
          <span className="usage__track">
            <span className="usage__fill" style={{ inlineSize: `${percent}%` }} />
          </span>
          {look !== "mini" && <span className={`usage__percent usage__percent--${level}`}>{percent}%</span>}
        </span>
      ))}
    </span>
  );
}

/** An agent in a chat seldom tells its limits by itself, in a terminal it does so all the time. The core asks only if they are old. */
function useFreshLimits(accountId: string | undefined): void {
  const now = useNow();
  useEffect(() => {
    if (accountId && now && !document.hidden) send("refreshLimits", [accountId]);
  }, [accountId, now]);
}

const PLACES = { row: "usageInProjects", mini: "usageInTabs", line: "usageInChat" } as const;

/** The limits of the account a tab works under and the context of its agent, if the user wants them here. */
export function TabUsage({ tab, look }: { tab: Tab; look: "mini" | "row" | "line" }) {
  const accountId = useView(({ app }) => {
    if (!app) return undefined;
    if (tab.kind === "terminal" || tab.kind === "chat") return accountOfTab(app, tab)?.id;
    // A file works under no account; the card then shows what the project has used.
    const project = app.projects.find(({ id }) => id === tab.projectId);
    return look === "row" && project ? accountOf(app, project, usualAgent(project, app.settings))?.id : undefined;
  });
  const withoutBars = !useSettings()[PLACES[look]];
  useFreshLimits(look === "line" && !withoutBars ? accountId : undefined);
  const shown = { accountId, look, withoutBars };
  if (tab.kind !== "terminal" && tab.kind !== "chat") return look === "row" ? <UsageView {...shown} /> : null;
  return <UsageView {...shown} context={tab.context} provider={agentOf(tab)} />;
}
