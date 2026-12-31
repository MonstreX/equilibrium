import { accountFor, accountsOf, isOpenIn } from "@shared/accounts";
import { aboutAgent, agentsOn, usualAgent } from "@shared/agents";
import type { PastConversation } from "@shared/api";
import { projectsBeside } from "@shared/machines";
import type { SessionChoice } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, AppState, Project, ProviderId } from "@shared/types";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { openUnder, startAccount } from "../accounts";
import { bridge, closeSession, showError } from "../state";
import { AgentSelect } from "./AgentSelect";

/** The window gives the focus back to where it was opened from, but the user goes on in the new chat. */
function closeForChat(): void {
  flushSync(closeSession);
  document.querySelector<HTMLElement>(".chat .composer__text")?.focus();
}

/** Where the conversation was held; it need not be a project of the app. */
type Place = Pick<Project, "env" | "accounts">;

interface AccountProps {
  accounts: Account[];
  value: Account | undefined;
  label: string;
  onChange(id: string): void;
}

/** Nothing to choose from with one account. */
function AccountSelect({ accounts, value, label, onChange }: AccountProps) {
  if (accounts.length < 2) return null;
  return (
    <select className="field" aria-label={label} value={value?.id} onChange={(event) => onChange(event.target.value)}>
      {accounts.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** The chosen account, as long as the project and the agent have it. */
function useAccount(app: AppState, project: Place, provider: ProviderId, usual?: Account, first?: string) {
  const [chosen, choose] = useState(first);
  const accounts = accountsOf(app, project, provider);
  const value = accounts.find(({ id }) => id === chosen) ?? usual ?? startAccount(app, project, provider);
  return { accounts, value, onChange: choose };
}

interface Props {
  app: AppState;
  past: PastConversation;
  /** Gets the work without another choice. */
  to?: Pick<SessionChoice, "provider" | "accountId">;
  onBack(): void;
}

/** No chat opens in an inactive project, and the file cannot go to another computer. */
const takersOf = (app: AppState, { env }: PastConversation): Project[] =>
  projectsBeside(app.projects, env).filter(({ inactive }) => !inactive);

/** Hands a conversation over to another agent: what it has to know is written into a file of the project. */
export function HandOver(props: Props) {
  const { app, past } = props;
  const source = app.projects.find(({ id }) => id === past.projectId);
  const active = takersOf(app, past);
  const usual = [source?.id, app.activeProjectId].flatMap((id) => active.find((one) => one.id === id) ?? [])[0];
  const first = usual ?? active[0];
  return first ? <HandOverForm {...props} {...{ source, first }} /> : null;
}

/** Whoever closes the window or goes away from the page has given up. */
function useGivingUp(sessionId: string) {
  const state = useRef({ hasLeft: false, isWorking: false });
  useEffect(() => {
    const { current } = state;
    current.hasLeft = false;
    return () => {
      current.hasLeft = true;
      if (current.isWorking) bridge.invoke("stopHandOver", sessionId).catch(showError);
    };
  }, [sessionId]);
  return state.current;
}

interface FormProps extends Props {
  source: Project | undefined;
  first: Project;
}

function HandOverForm({ app, source, first, past, to: wanted, onBack }: FormProps) {
  const [projectId, setProjectId] = useState(first.id);
  const target = app.projects.find(({ id }) => id === projectId) ?? first;
  // Of an agent without accounts nobody knows whether the user has it, so it is only there to be chosen.
  const others = agentsOn(app.settings).filter((id) => id !== past.provider && accountsOf(app, target, id).length > 0);
  const [provider, setProvider] = useState<ProviderId>(wanted?.provider ?? others[0] ?? usualAgent(past, app.settings));
  const [byAgent, setByAgent] = useState(false);
  const [focus, setFocus] = useState("");
  const [isWorking, setWorking] = useState(false);
  const attempt = useGivingUp(past.sessionId);
  const taker = useAccount(app, target, provider, undefined, wanted?.accountId);
  const tab = app.tabs.find((one) => isOpenIn(one, past.sessionId));
  const isWork = tab?.kind === "chat" || tab?.kind === "terminal";
  const place = source ?? { env: past.env, accounts: {} };
  const writer = useAccount(app, place, past.provider, isWork ? accountFor(app, tab, past.provider) : undefined);
  const handOver = async () => {
    const to = { projectId: target.id, provider, accountId: taker.value?.id };
    const how = { focus, writer: byAgent ? { accountId: source && writer.value?.id } : undefined };
    const run = () =>
      openUnder(target, taker.value, async () => {
        // The user may have given up while the accounts were made ready.
        if (attempt.hasLeft) return;
        await bridge.invoke("handOver", past, to, how);
        attempt.isWorking = false;
        if (attempt.hasLeft) return;
        await bridge.invoke("setActiveProject", target.id);
        if (!attempt.hasLeft) closeForChat();
      });
    await (byAgent && source ? openUnder(source, writer.value, run) : run());
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setWorking(true);
    attempt.isWorking = true;
    handOver()
      .catch((error) => attempt.hasLeft || showError(error))
      .finally(() => {
        attempt.isWorking = false;
        setWorking(false);
      });
  };
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => action.current?.focus(), []);
  const { name: agent, sideCommands } = aboutAgent(past.provider);
  const canBeAsked = sideCommands.length > 0;
  return (
    <form className="form" noValidate onSubmit={submit}>
      <p className="form__site">{past.title || t().agents.untitled}</p>
      <fieldset className="form__group form" disabled={isWorking}>
        <legend>{t().handOver.to}</legend>
        <label className="form__row">
          {t().handOver.project}
          <select className="field" value={target.id} onChange={(event) => setProjectId(event.target.value)}>
            {takersOf(app, past).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div className="form__line">
          <AgentSelect value={provider} onChange={setProvider} />
          <AccountSelect {...taker} label={t().handOver.account} />
        </div>
      </fieldset>
      <fieldset className="form__group form" disabled={isWorking}>
        <legend>{t().handOver.writes}</legend>
        <label className="form__check">
          <input type="radio" name="writer" checked={!byAgent} onChange={() => setByAgent(false)} />
          {t().handOver.byApp}
        </label>
        {canBeAsked && (
          <label className="form__check">
            <input type="radio" name="writer" checked={byAgent} onChange={() => setByAgent(true)} />
            {t().handOver.byAgent(agent)}
          </label>
        )}
        {/* Only a project can make its conversations known to other accounts. */}
        {byAgent && source && <AccountSelect {...writer} label={t().handOver.writer} />}
      </fieldset>
      <label className="form__row">
        {t().handOver.focus}
        <textarea
          className="field"
          rows={3}
          maxLength={4000}
          placeholder={t().handOver.focusHint}
          disabled={isWorking}
          value={focus}
          onChange={(event) => setFocus(event.target.value)}
        />
      </label>
      <p className="remark" role="status">
        {isWorking && (byAgent ? t().handOver.writing(agent) : t().handOver.working)}
      </p>
      <div className="modal__buttons">
        <button type="button" className="button session__back" disabled={isWorking} onClick={onBack}>
          {t().session.back}
        </button>
        <button type="button" className="button" onClick={closeSession}>
          {t().words.cancel}
        </button>
        <button
          type="submit"
          className="button button--main"
          ref={action}
          disabled={isWorking || agentsOn(app.settings).length === 0}
        >
          {t().handOver.action}
        </button>
      </div>
    </form>
  );
}
