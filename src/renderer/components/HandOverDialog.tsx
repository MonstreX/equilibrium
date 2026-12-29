import { accountFor, accountsOf, isOpenIn } from "@shared/accounts";
import { aboutAgent, agentsOn, usualAgent } from "@shared/agents";
import type { PastConversation } from "@shared/api";
import { t } from "@shared/texts";
import type { Account, AppState, Project, ProviderId } from "@shared/types";
import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { openUnder, startAccount } from "../accounts";
import { bridge, showError, useView } from "../state";
import { AgentSelect } from "./AgentSelect";
import { Modal } from "./Dialogs";

const close = () => useView.setState({ handOverOf: null });

/** The dialog gives the focus back to where it was opened from, but the user goes on in the new chat. */
function closeForChat(): void {
  flushSync(close);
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
function useAccount(app: AppState, project: Place, provider: ProviderId, usual?: Account) {
  const [chosen, choose] = useState<string>();
  const accounts = accountsOf(app, project, provider);
  const value = accounts.find(({ id }) => id === chosen) ?? usual ?? startAccount(app, project, provider);
  return { accounts, value, onChange: choose };
}

/** Hands a conversation over to another agent: what it has to know is written into a file of the project. */
export function HandOverDialog() {
  const past = useView((view) => view.handOverOf);
  const app = useView((view) => view.app);
  const source = app?.projects.find(({ id }) => id === past?.projectId);
  // No chat opens in an inactive project.
  const active = app?.projects.filter(({ inactive }) => !inactive) ?? [];
  const first = [source?.id, app?.activeProjectId].flatMap((id) => active.find((one) => one.id === id) ?? [])[0];
  const usual = first ?? active[0];
  return past && app && usual ? <HandOver key={past.sessionId} {...{ app, source, past }} first={usual} /> : null;
}

interface Props {
  app: AppState;
  source: Project | undefined;
  /** Gets the work without another choice. */
  first: Project;
  past: PastConversation;
}

function HandOver({ app, source, first, past }: Props) {
  const [projectId, setProjectId] = useState(first.id);
  const target = app.projects.find(({ id }) => id === projectId) ?? first;
  // Of an agent without accounts nobody knows whether the user has it, so it is only there to be chosen.
  const others = agentsOn(app.settings).filter((id) => id !== past.provider && accountsOf(app, target, id).length > 0);
  const [provider, setProvider] = useState<ProviderId>(others[0] ?? usualAgent(past, app.settings));
  const [byAgent, setByAgent] = useState(false);
  const [focus, setFocus] = useState("");
  const [isWorking, setWorking] = useState(false);
  const hasLeft = useRef(false);
  const taker = useAccount(app, target, provider);
  const tab = app.tabs.find((one) => isOpenIn(one, past.sessionId));
  const isWork = tab?.kind === "chat" || tab?.kind === "terminal";
  const place = source ?? { env: past.env, accounts: {} };
  const writer = useAccount(app, place, past.provider, isWork ? accountFor(app, tab, past.provider) : undefined);
  const leave = () => {
    hasLeft.current = true;
    if (isWorking) bridge.invoke("stopHandOver", past.sessionId).catch(showError);
    close();
  };
  const handOver = async () => {
    const to = { projectId: target.id, provider, accountId: taker.value?.id };
    const how = { focus, writer: byAgent ? { accountId: source && writer.value?.id } : undefined };
    const run = () =>
      openUnder(target, taker.value, async () => {
        // The user may have given up while the accounts were made ready.
        if (hasLeft.current) return;
        await bridge.invoke("handOver", past, to, how);
        if (hasLeft.current) return;
        await bridge.invoke("setActiveProject", target.id);
        if (!hasLeft.current) closeForChat();
      });
    await (byAgent && source ? openUnder(source, writer.value, run) : run());
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setWorking(true);
    handOver()
      .catch((error) => hasLeft.current || showError(error))
      .finally(() => setWorking(false));
  };
  const { name: agent, sideCommands } = aboutAgent(past.provider);
  const canBeAsked = sideCommands.length > 0;
  return (
    <Modal title={t().handOver.title} onClose={leave}>
      <form className="form" noValidate onSubmit={submit}>
        <p className="form__site">{past.title || t().agents.untitled}</p>
        <fieldset className="form__group form" disabled={isWorking}>
          <legend>{t().handOver.to}</legend>
          <label className="form__row">
            {t().handOver.project}
            <select className="field" value={target.id} onChange={(event) => setProjectId(event.target.value)}>
              {app.projects
                .filter(({ inactive }) => !inactive)
                .map(({ id, name }) => (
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
          <button type="button" className="button" onClick={leave}>
            {t().words.cancel}
          </button>
          <button
            type="submit"
            className="button button--main"
            data-first-focus
            disabled={isWorking || agentsOn(app.settings).length === 0}
          >
            {t().handOver.action}
          </button>
        </div>
      </form>
    </Modal>
  );
}
