import { LOGINS, type Login, type Machine, readAddress, targetOf } from "@shared/machines";
import { t } from "@shared/texts";
import { useEffect, useId, useState } from "react";
import { bridge, showError } from "../state";

/** What the user has written about a server. */
export type Draft = Required<Omit<Machine, "id">>;

export const EMPTY_DRAFT: Draft = { name: "", address: "", login: "auto", keyFile: "" };

/** The server the user means, or `null` as long as something is missing or wrong. */
export function serverFrom(id: string, { name, address, login, keyFile }: Draft): Machine | null {
  const file = login === "key" ? keyFile.trim() : "";
  const machine = { id, name: name.trim(), address: address.trim(), login, ...(file && { keyFile: file }) };
  const target = targetOf(machine);
  if (!target || (login === "key" && target.keyFile === undefined)) return null;
  return { ...machine, name: machine.name || target.host };
}

function wrongIn(address: string): string {
  if (!address.trim()) return "";
  const read = readAddress(address);
  if ("option" in read) return t().servers.otherOption(read.option);
  return "isWrong" in read ? t().servers.wrong : "";
}

/** Names from the settings of `ssh`: these servers are known already. */
function useHosts(): string[] {
  const [hosts, setHosts] = useState<string[]>([]);
  useEffect(() => {
    bridge.invoke("machineHosts").then(setHosts, showError);
  }, []);
  return hosts;
}

interface Props {
  draft: Draft;
  onChange(draft: Draft): void;
}

function AddressField({ draft, onChange }: Props) {
  const hosts = useHosts();
  const [list, note] = [useId(), useId()];
  const wrong = wrongIn(draft.address);
  return (
    <>
      <label className="form__row">
        {t().servers.address}
        <input
          className="field"
          data-first-focus
          placeholder="me@example.com"
          list={list}
          maxLength={4096}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={wrong !== ""}
          aria-describedby={note}
          value={draft.address}
          onChange={({ target }) => onChange({ ...draft, address: target.value })}
        />
      </label>
      <datalist id={list}>
        {hosts.map((host) => (
          <option key={host} value={host} />
        ))}
      </datalist>
      <p id={note} className={`form__note${wrong ? " form__note--wrong" : ""}`} role="status">
        {wrong || t().servers.addressHint}
      </p>
    </>
  );
}

function KeyField({ draft, onChange }: Props) {
  const id = useId();
  const words = t().servers;
  const choose = () => {
    bridge.invoke("pickKeyFile").then((keyFile) => keyFile && onChange({ ...draft, keyFile }), showError);
  };
  return (
    <div className="form__row">
      <label htmlFor={id}>{words.keyFile}</label>
      <div className="form__line form__line--whole">
        <input
          id={id}
          className="field"
          placeholder="~/.ssh/id_ed25519"
          maxLength={4096}
          spellCheck={false}
          value={draft.keyFile}
          onChange={({ target }) => onChange({ ...draft, keyFile: target.value })}
        />
        <button type="button" className="button" onClick={choose}>
          {words.chooseKey}
        </button>
      </div>
    </div>
  );
}

/** The fields about a server: where it is, how the user logs in and what it is called. */
export function ServerFields({ draft, onChange }: Props) {
  const words = t().servers;
  const read = readAddress(draft.address);
  return (
    <>
      <AddressField draft={draft} onChange={onChange} />
      <label className="form__row">
        {words.login}
        <select
          className="field"
          value={draft.login}
          onChange={({ target }) => onChange({ ...draft, login: target.value as Login })}
        >
          {LOGINS.map((login) => (
            <option key={login} value={login}>
              {words.logins[login]}
            </option>
          ))}
        </select>
      </label>
      {draft.login === "key" && <KeyField draft={draft} onChange={onChange} />}
      <label className="form__row">
        {words.name}
        <input
          className="field"
          placeholder={"target" in read ? read.target.host : ""}
          maxLength={60}
          value={draft.name}
          onChange={({ target }) => onChange({ ...draft, name: target.value })}
        />
      </label>
    </>
  );
}
