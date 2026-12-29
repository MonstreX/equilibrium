import { accountFor, accountsOf, shellEnv } from "@shared/accounts";
import { aboutAgent, agentsOn } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, Project, ProviderId, Tab } from "@shared/types";
import { useEffect } from "react";
import { switchAccount } from "../accounts";
import { send, showError, useSettings, useView } from "../state";
import { MenuGroup, MenuItem } from "./Menu";
import { ProviderIcon } from "./ProviderIcon";
import { UsageView } from "./UsageView";

interface RowsProps {
  /** All of one agent. */
  accounts: Account[];
  current: Account | undefined;
  onSelect(account: Account): void;
}

/** Accounts to choose from, with what is left of their limits. */
export function AccountRows({ accounts, current, onSelect }: RowsProps) {
  const ids = accounts.map(({ id }) => id).join(" ");
  useEffect(() => {
    if (ids) send("refreshLimits", ids.split(" "));
  }, [ids]);
  return accounts.map((account) => (
    <MenuItem
      key={account.id}
      icon={<ProviderIcon provider={account.provider} />}
      chosen={account === current}
      onSelect={() => onSelect(account)}
    >
      <span className="account-choice">
        {account.name}
        <UsageView accountId={account.id} />
      </span>
    </MenuItem>
  ));
}

/** The part of the menu of a tab that shows and changes its accounts. */
export function AccountItems({ project, tab }: { project: Project; tab: Tab }) {
  const app = useView((view) => view.app);
  const settings = useSettings();
  const work = tab.kind === "terminal" || tab.kind === "chat" ? tab : undefined;
  // An ordinary shell is there for every agent.
  const own: ProviderId | undefined = work?.kind === "chat" ? work.provider : work?.agent?.provider;
  const groups = (own ? [own] : agentsOn(settings))
    .map((provider) => ({ provider, accounts: app ? accountsOf(app, project, provider) : [] }))
    .filter(({ accounts }) => accounts.length > 0);
  // Accounts of the project mean nothing to a shell of another system.
  const isHere = work !== undefined && (work.kind === "chat" || shellEnv(work.shell) === project.env);
  if (!app || !isHere) return null;
  const ids = groups.flatMap(({ accounts }) => accounts.map(({ id }) => id));
  return (
    <>
      {groups.map(({ provider, accounts }) => {
        const current = accountFor(app, work, provider);
        return (
          <MenuGroup key={provider} title={`${t().profiles.ofTab}: ${aboutAgent(provider).name}`}>
            <AccountRows
              accounts={accounts}
              current={current}
              onSelect={(account) => {
                if (account !== current) switchAccount(project, account, tab.id).catch(showError);
              }}
            />
          </MenuGroup>
        );
      })}
      <MenuGroup>
        {ids.length > 0 && (
          <MenuItem icon="refresh" onSelect={() => send("refreshLimits", ids, true)}>
            {t().profiles.refreshLimits}
          </MenuItem>
        )}
        <MenuItem icon="settings" onSelect={() => useView.setState({ settingsPage: "accounts" })}>
          {t().project.accounts}
        </MenuItem>
      </MenuGroup>
    </>
  );
}
