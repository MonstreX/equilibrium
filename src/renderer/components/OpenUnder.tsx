import { accountOf, accountsOf } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, AppState, Project, ProviderId } from "@shared/types";
import type { ReactNode } from "react";
import { openUnder, startAccount } from "../accounts";
import type { IconName } from "../icons/Icon";
import { showError } from "../state";
import { AccountRows } from "./AccountItems";
import { MenuGroup, MenuItem, SubMenu } from "./Menu";

interface Props {
  app: AppState;
  project: Project;
  icon: IconName | ReactNode;
  text: string;
  /** Its name where the words alone say too little. */
  label?: string;
  /** Whose accounts there are to choose from. */
  providers: ProviderId[];
  /** Works also without an account, as a shell does. */
  isFree?: boolean;
  /** Without an account it takes the usual one of the project. */
  onOpen(account?: Account): unknown;
}

/** Something to open: a click takes the usual account, the menu beside it offers the others. */
export function OpenUnder({ app, project, icon, text, label, providers, isFree, onOpen }: Props) {
  const known = providers
    .map((provider) => ({
      provider,
      accounts: accountsOf(app, project, provider),
      // A shell without a choice has none of them, but an agent typed in it takes the usual one.
      first: isFree ? accountOf(app, project, provider) : startAccount(app, project, provider),
    }))
    .filter(({ accounts }) => accounts.length > 0);
  const first = isFree ? undefined : known[0]?.first;
  const open = (account?: Account) => openUnder(project, account, () => onOpen(account)).catch(showError);
  // Nothing to choose from if every agent has one account at most, and that is the one it takes anyway.
  if (known.every(({ accounts, first: taken }) => accounts.length === 1 && accounts[0] === taken)) {
    return (
      <MenuItem icon={icon} label={label} note={first?.name} onSelect={() => open(first)}>
        {text}
      </MenuItem>
    );
  }
  return (
    <SubMenu icon={icon} text={text} label={label} note={first?.name} onSelect={() => open(first)}>
      {isFree && (
        <MenuGroup>
          <MenuItem icon="terminal" onSelect={() => open()}>
            {t().newTab.free}
          </MenuItem>
        </MenuGroup>
      )}
      {known.map(({ provider, accounts }) => (
        <MenuGroup key={provider} title={t().newTab.accountOf(aboutAgent(provider).name)}>
          <AccountRows accounts={accounts} current={first} onSelect={open} />
        </MenuGroup>
      ))}
    </SubMenu>
  );
}
