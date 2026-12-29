import { aboutAgent, agentsOn, FIRST_AGENT } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, AccountStatus, EnvId, ProviderId } from "@shared/types";
import { type FormEvent, useEffect, useState } from "react";
import { envName } from "../accounts";
import { AgentSelect } from "../components/AgentSelect";
import { IconButton } from "../components/IconButton";
import { UsageView } from "../components/UsageView";
import { bridge, send, settingsNow, showError, useSettings, useView } from "../state";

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

const hasAccounts = (id: ProviderId) => aboutAgent(id).profile !== undefined;

function NewAccount({ canLogin, onAdded }: { canLogin: boolean; onAdded(account: Account): void }) {
  const [envs, setEnvs] = useState<EnvId[]>([bridge.host]);
  const [env, setEnv] = useState<EnvId>(bridge.host);
  const [provider, setProvider] = useState<ProviderId>(agentsOn(settingsNow()).find(hasAccounts) ?? FIRST_AGENT);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const isAnyOn = agentsOn(useSettings()).some(hasAccounts);
  useEffect(() => {
    bridge.invoke("listEnvs").then(setEnvs, showError);
  }, []);

  const add = (event: FormEvent) => {
    event.preventDefault();
    setAdding(true);
    setNote(t().profiles.creating);
    bridge
      .invoke("addAccount", { provider, env, name: name.trim() })
      .then(onAdded, showError)
      .finally(() => {
        setAdding(false);
        setNote("");
      });
  };
  return (
    <form className="form form__group" noValidate onSubmit={add}>
      <div className="form__line">
        <input
          className="field"
          aria-label={t().profiles.newName}
          placeholder={t().profiles.newNameHint}
          required
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <AgentSelect value={provider} onChange={setProvider} isFor={hasAccounts} />
        <select
          className="field"
          aria-label={t().profiles.environment}
          value={env}
          onChange={(event) => setEnv(event.target.value as EnvId)}
        >
          {envs.map((id) => (
            <option key={id} value={id}>
              {envName(id)}
            </option>
          ))}
        </select>
      </div>
      <div className="form__line">
        <button
          type="submit"
          className="button button--main"
          disabled={!canLogin || !isAnyOn || adding || !name.trim()}
        >
          {t().profiles.addAndLogin}
        </button>
        <span className="account__status" aria-live="polite">
          {canLogin ? note : t().profiles.needTerminal}
        </span>
      </div>
    </form>
  );
}
