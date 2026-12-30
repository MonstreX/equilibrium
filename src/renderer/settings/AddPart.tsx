import type { OwnAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account } from "@shared/types";
import { type FormEvent, useState } from "react";
import { envName } from "../accounts";
import { NewAccount } from "../components/NewAccount";
import { bridge, changeSettings, send, settingsNow, showError } from "../state";
import type { Shown } from "./Agents";

const EMPTY = { name: "", command: "", inTerminal: "" };
type Field = keyof typeof EMPTY;

/** Any program that speaks the Agent Client Protocol, by the command that starts it. */
function OwnAgentForm({ onShow }: { onShow(shown: Shown): void }) {
  const [fresh, setFresh] = useState(EMPTY);
  const words = t().settings.own;
  const [name, command, inTerminal] = [fresh.name.trim(), fresh.command.trim(), fresh.inTerminal.trim()];
  const add = (event: FormEvent) => {
    event.preventDefault();
    const agent: OwnAgent = { id: `own:${crypto.randomUUID()}`, name, command, ...(inTerminal ? { inTerminal } : {}) };
    changeSettings({ ownAgents: [...settingsNow().ownAgents, agent] });
    onShow({ agent: agent.id });
  };
  const field = (id: Field, hint: string, maxLength: number) => (
    <label className="form__row">
      {words[id]}
      <input
        className="field"
        placeholder={hint}
        maxLength={maxLength}
        value={fresh[id]}
        onChange={(event) => setFresh({ ...fresh, [id]: event.target.value })}
      />
    </label>
  );
  return (
    <form className="form form__group" noValidate onSubmit={add}>
      {field("name", "Gemini", 60)}
      {field("command", "gemini --acp", 2000)}
      {field("inTerminal", "gemini", 2000)}
      <div className="form__line">
        <button type="submit" className="button" disabled={!name || !command}>
          {t().words.add}
        </button>
      </div>
    </form>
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
    <div className="form__line">
      <button type="button" className="button" disabled={searching} onClick={find}>
        {words.findExisting}
      </button>
      <span className="account__status" aria-live="polite">
        {note}
      </span>
    </div>
  );
}

/** What can come onto the list: an account of an agent the app knows, or another agent. */
export function AddPart({ onShow }: { onShow(shown: Shown): void }) {
  const words = t().settings.agents;
  const added = ({ id: accountId, provider, env }: Account) => {
    onShow({ accountId });
    send("openLogin", env, { provider, accountId });
  };
  return (
    <section className="agents__one" aria-label={words.add}>
      <h4 className="agents__title">{t().profiles.newNameHint}</h4>
      <NewAccount onAdded={added} />
      <FindAccounts />
      <h4 className="agents__title">{words.byCommand}</h4>
      <p className="setting__hint">{words.byCommandHint}</p>
      <OwnAgentForm onShow={onShow} />
    </section>
  );
}
