import { aboutAgent } from "@shared/agents";
import { t } from "@shared/texts";
import type { Account } from "@shared/types";
import { useState } from "react";
import { changeSign, envName } from "../accounts";
import { useCheck } from "../agent-checks";
import { ACCOUNT_COLORS, signOf, tellCheck } from "../choices";
import { AccountSign } from "../components/AccountSign";
import { UsageView, useNow } from "../components/UsageView";
import { bridge, send, showError, useView } from "../state";
import type { Shown } from "./Agents";

/** The letters and the colour the user tells the account by. Without a choice they come from its name and place. */
function SignFields({ account }: { account: Account }) {
  const accounts = useView((view) => view.app?.accounts) ?? [account];
  const [letters, setLetters] = useState(account.letters ?? "");
  const usual = signOf({ ...account, letters: undefined, color: undefined }, accounts);
  const words = t().settings.agents;
  const type = (value: string) => {
    const short = [...value.trim()].slice(0, 2).join("");
    setLetters(short);
    changeSign(account.id, { letters: short });
  };
  return (
    <fieldset className="agents__fields" aria-label={words.sign}>
      <h5 className="agents__part">{words.sign}</h5>
      <div className="agents__sign">
        <input
          className="field agents__letters"
          aria-label={words.letters}
          placeholder={usual.letters}
          value={letters}
          onChange={({ target }) => type(target.value)}
        />
        {["", ...ACCOUNT_COLORS].map((color, place) => {
          const name = color ? words.color(place) : words.usualColor;
          return (
            <label key={color} className="agents__color" title={name}>
              <input
                type="radio"
                name={`color ${account.id}`}
                aria-label={name}
                checked={(account.color ?? "") === color}
                onChange={() => changeSign(account.id, { color })}
              />
              <span className="agents__dot" style={{ background: color || usual.color }}>
                {!color && "A"}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** One account: who is logged in, what is left of its limits, its name and its sign. */
export function AccountDetails({ account, onShow }: { account: Account; onShow(shown: Shown): void }) {
  const { id, provider, name, env, dir } = account;
  const check = useCheck(env, { provider, account });
  const limits = useView((view) => view.app?.limits[id]);
  const { text, isWarning } = tellCheck(check, limits, useNow());
  const words = t().profiles;
  const isIn = check?.state === "ready";
  const rename = (value: string) => {
    if (value.trim() && value.trim() !== name) send("updateAccount", id, { name: value.trim() });
  };
  const remove = () => bridge.invoke("removeAccount", id).then(() => onShow({ agent: provider }), showError);
  const facts = [aboutAgent(provider).longName, envName(env), check?.email, check?.plan];
  return (
    <section className="agents__one" aria-label={name}>
      <h4 className="agents__title">
        <AccountSign account={account} />
        {name}
      </h4>
      <p className="account__status">{facts.filter(Boolean).join(" · ")}</p>
      <div className="agents__state">
        <span className={`worker__state${isWarning ? " worker__state--warning" : ""}`}>{check?.reason ?? text}</span>
        <UsageView accountId={id} />
      </div>
      <label className="form__row">
        {t().settings.own.name}
        <input className="field" defaultValue={name} maxLength={60} onBlur={({ target }) => rename(target.value)} />
      </label>
      <SignFields account={account} />
      <div className="form__line">
        <button
          type="button"
          className={`button${check?.state === "loggedOut" ? " button--main" : ""}`}
          disabled={!check || check.state === "missing"}
          title={isIn ? words.loginWorks : undefined}
          onClick={() => send("openLogin", env, { provider, accountId: id })}
        >
          {isIn ? words.loginAgain : words.login}
        </button>
        <button type="button" className="button" title={words.keepsFolder} onClick={() => void remove()}>
          {words.takeOff}
        </button>
      </div>
      <dl className="agents__facts">
        <dt>{t().settings.agents.folder}</dt>
        <dd title={dir ?? undefined}>{dir ?? words.main}</dd>
      </dl>
    </section>
  );
}
