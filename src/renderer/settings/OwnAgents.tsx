import type { OwnAgent } from "@shared/agents";
import { t } from "@shared/texts";
import { type FormEvent, useState } from "react";
import { IconButton } from "../components/IconButton";
import { ProviderIcon } from "../components/ProviderIcon";
import { changeSettings, useSettings } from "../state";

const EMPTY = { name: "", command: "", inTerminal: "" };
type Field = keyof typeof EMPTY;

/** Agents the user adds by the command that starts them. Their tabs stay when they are taken off the list. */
export function OwnAgents() {
  const { ownAgents } = useSettings();
  const [fresh, setFresh] = useState(EMPTY);
  const words = t().settings.own;
  const [name, command, inTerminal] = [fresh.name.trim(), fresh.command.trim(), fresh.inTerminal.trim()];
  const add = (event: FormEvent) => {
    event.preventDefault();
    const agent: OwnAgent = { id: `own:${crypto.randomUUID()}`, name, command, ...(inTerminal ? { inTerminal } : {}) };
    changeSettings({ ownAgents: [...ownAgents, agent] });
    setFresh(EMPTY);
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
    <>
      {ownAgents.length > 0 && (
        <ul className="account-list">
          {ownAgents.map((one) => (
            <li key={one.id} className="account">
              <div className="form__line">
                <span className="form__site">
                  <ProviderIcon provider={one.id} /> {one.name}
                </span>
                <IconButton
                  icon="trash"
                  label={`${t().words.remove}: ${one.name}`}
                  onClick={() => changeSettings({ ownAgents: ownAgents.filter(({ id }) => id !== one.id) })}
                />
              </div>
              <p className="account__status">
                <code>{[one.command, one.inTerminal].filter(Boolean).join(" · ")}</code>
              </p>
            </li>
          ))}
        </ul>
      )}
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
    </>
  );
}
