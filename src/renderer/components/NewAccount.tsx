import { aboutAgent, agentsOn, FIRST_AGENT } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account, EnvId, ProviderId } from "@shared/types";
import { type FormEvent, type ReactNode, useState } from "react";
import { envName } from "../accounts";
import { useEnvs } from "../envs";
import { bridge, settingsNow, showError, useSettings } from "../state";
import { AgentSelect } from "./AgentSelect";

const hasAccounts = (id: ProviderId) => aboutAgent(id).profile !== undefined;

function EnvSelect({ value, onChange }: { value: EnvId; onChange(env: EnvId): void }) {
  const envs = useEnvs();
  return (
    <select
      className="field"
      aria-label={t().profiles.environment}
      value={value}
      onChange={(event) => onChange(event.target.value as EnvId)}
    >
      {envs.map((id) => (
        <option key={id} value={id}>
          {envName(id)}
        </option>
      ))}
    </select>
  );
}

interface Props {
  /** The system the account is for; without it the user chooses. */
  env?: EnvId;
  canLogin: boolean;
  onAdded(account: Account): void;
  /** What stands before the button. */
  children?: ReactNode;
}

/** An account begins with its agent and a name; its login comes right after. */
export function NewAccount({ env: given, canLogin, onAdded, children }: Props) {
  const [chosen, setEnv] = useState<EnvId>(bridge.host);
  const env = given ?? chosen;
  const [provider, setProvider] = useState<ProviderId>(agentsOn(settingsNow()).find(hasAccounts) ?? FIRST_AGENT);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const isAnyOn = agentsOn(useSettings()).some(hasAccounts);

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
          data-first-focus
          required
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <AgentSelect value={provider} onChange={setProvider} isFor={hasAccounts} />
        {!given && <EnvSelect value={env} onChange={setEnv} />}
      </div>
      <div className="form__line">
        {children}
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
