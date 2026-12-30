import { aboutAgent, agentsOn } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, AccountStatus } from "@shared/types";
import { useEffect, useState } from "react";
import { envName } from "../accounts";
import { IconButton } from "../components/IconButton";
import { NewAccount } from "../components/NewAccount";
import { UsageView } from "../components/UsageView";
import { bridge, send, showError, useSettings, useView } from "../state";

/** The accounts of the agents: their logins, names and limits. */
export function Accounts() {
  const all = useView((view) => view.app?.accounts);
  const agents = agentsOn(useSettings());
  const accounts = all?.filter(({ provider }) => agents.includes(provider));
  const projectId = useView((view) => view.app?.activeProjectId ?? null);

  const login = async (account: Account) => {
    if (!projectId) throw new Error(t().profiles.needProject);
    useView.setState({ settingsPage: null });
    await bridge.invoke("loginAccount", account.id, projectId);
  };
  return (
    <>
      <ul className="account-list">
        {accounts?.map((account) => (
          <AccountRow key={account.id} account={account} onLogin={() => login(account).catch(showError)} />
        ))}
      </ul>
      <FindAccounts />
      <NewAccount canLogin={projectId !== null} onAdded={(account) => login(account).catch(showError)} />
    </>
  );
}

function statusText(status: AccountStatus | null): string {
  if (!status) return t().profiles.checking;
  if (status.error) return t().profiles.notChecked(status.error);
  if (!status.loggedIn) return t().profiles.loggedOut;
  return [status.email, status.plan].filter(Boolean).join(" · ") || t().profiles.loggedIn;
}

function AccountRow({ account, onLogin }: { account: Account; onLogin(): void }) {
  const { id, provider, name, env, dir } = account;
  const [status, setStatus] = useState<AccountStatus | null>(null);
  useEffect(() => {
    bridge
      .invoke("accountStatus", id)
      .then(setStatus, (error: Error) => setStatus({ accountId: id, loggedIn: false, error: error.message }));
  }, [id]);
  const rename = (value: string) => {
    if (value.trim() && value.trim() !== name) send("updateAccount", id, { name: value.trim() });
  };
  return (
    <li className="account">
      <div className="form__line">
        <input
          className="field"
          aria-label={t().profiles.nameOf(name)}
          defaultValue={name}
          maxLength={60}
          onBlur={(event) => rename(event.target.value)}
        />
        <button
          type="button"
          className={`button${status && !status.loggedIn ? " button--main" : ""}`}
          disabled={!status}
          title={status?.loggedIn ? t().profiles.loginWorks : undefined}
          onClick={onLogin}
        >
          {status?.loggedIn ? t().profiles.loginAgain : t().profiles.login}
        </button>
        <IconButton
          icon="trash"
          label={t().words.remove}
          title={`${t().words.remove}. ${t().profiles.keepsFolder}`}
          onClick={() => send("removeAccount", id)}
        />
      </div>
      <p className="account__status" title={dir ?? t().profiles.main}>
        {aboutAgent(provider).name} · {envName(env)} · {statusText(status)}
      </p>
      <UsageView accountId={id} />
    </li>
  );
}

/** Apart from the form of a new account: nothing has to be chosen for it. */
function FindAccounts() {
  const words = t().profiles;
  const [note, setNote] = useState(words.findsAll);
  const [searching, setSearching] = useState(false);
  const find = () => {
    setSearching(true);
    bridge
      .invoke("discoverAccounts")
      .then(({ found, skipped }) => {
        const result = found > 0 ? words.found(found) : words.noneFound;
        setNote(skipped.length > 0 ? `${result}. ${words.notSearched(skipped.map(envName).join(", "))}` : result);
      }, showError)
      .finally(() => setSearching(false));
  };
  return (
    <div className="form form__group">
      <div className="form__line">
        <button type="button" className="button" disabled={searching} onClick={find}>
          {words.findExisting}
        </button>
        <span className="account__status" aria-live="polite">
          {note}
        </span>
      </div>
    </div>
  );
}
