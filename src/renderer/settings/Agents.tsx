import { aboutAgent, agentsOn, allAgents, type ProviderId } from "@shared/agents";
import { perLanguage, t } from "@shared/texts";
import { namesOfModes } from "@shared/texts/names";
import type { Account, AppState } from "@shared/types";
import { useState } from "react";
import { envName } from "../accounts";
import { renewNow, useCheck, useLastLook } from "../agent-checks";
import { tellCheck, type Worker, workersOf } from "../choices";
import { AccountSign } from "../components/AccountSign";
import { ProviderIcon } from "../components/ProviderIcon";
import { useNow } from "../components/UsageView";
import { Icon } from "../icons/Icon";
import { bridge, showError, useView } from "../state";
import { AccountDetails } from "./AccountDetails";
import { AddPart } from "./AddPart";
import { AgentDetails, systemsOf } from "./AgentDetails";

const time = perLanguage((language) => new Intl.DateTimeFormat(language, { timeStyle: "short" }));

/** What is shown beside the list. */
export type Shown = { agent: ProviderId } | { accountId: string } | "add";

interface EntryProps {
  worker: Worker;
  env: Account["env"];
  isShown: boolean;
  onChoose(): void;
}

function StateOf({ worker, env }: Pick<EntryProps, "worker" | "env">) {
  const { account } = worker;
  const check = useCheck(env, worker);
  const limits = useView((view) => (account ? view.app?.limits[account.id] : undefined));
  const { text, isWarning } = tellCheck(check, limits, useNow());
  return (
    <span className={`worker__state${isWarning ? " worker__state--warning" : ""}`} title={check?.reason}>
      {text}
    </span>
  );
}

function AccountEntry({ worker, account, env, isShown, onChoose }: EntryProps & { account: Account }) {
  const isElsewhere = env !== bridge.host;
  return (
    <li>
      <button
        type="button"
        className="agents__entry agents__account"
        aria-current={isShown || undefined}
        onClick={onChoose}
      >
        <AccountSign account={account} />
        <span className="agents__name">
          {account.name}
          {isElsewhere && <span className="agents__env">{` ${envName(env)}`}</span>}
        </span>
        <StateOf worker={worker} env={env} />
      </button>
    </li>
  );
}

interface AgentProps {
  app: AppState;
  provider: ProviderId;
  shown: Shown;
  onShow(shown: Shown): void;
}

/** An agent with its accounts. One that is switched off is asked for nothing, and its accounts come back with it. */
function AgentEntry({ app, provider, shown, onShow }: AgentProps) {
  const isOn = agentsOn(app.settings).includes(provider);
  const accounts = isOn ? app.accounts.filter((account) => account.provider === provider) : [];
  const isShown = shown !== "add" && "agent" in shown && shown.agent === provider;
  return (
    <li>
      <button
        type="button"
        className="agents__entry"
        aria-current={isShown || undefined}
        onClick={() => onShow({ agent: provider })}
      >
        <ProviderIcon provider={provider} />
        <span className="agents__name">{aboutAgent(provider).longName}</span>
        {!isOn && <span className="worker__state">{t().settings.agents.off}</span>}
        {isOn && accounts.length === 0 && <StateOf worker={{ provider }} env={bridge.host} />}
      </button>
      {accounts.length > 0 && (
        <ul>
          {accounts.map((account) => (
            <AccountEntry
              key={account.id}
              {...{ account, env: account.env, worker: { provider, account } }}
              isShown={shown !== "add" && "accountId" in shown && shown.accountId === account.id}
              onChoose={() => onShow({ accountId: account.id })}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Everything the page tells is asked anew. No system is started for it. */
function Refresh({ app }: { app: AppState }) {
  const { at, isAsking } = useLastLook();
  const words = t().settings.agents;
  const refresh = () => {
    const places = agentsOn(app.settings).flatMap((provider) =>
      systemsOf(app, provider).flatMap((env) => workersOf(app, { env }, provider).map((worker) => ({ env, worker }))),
    );
    renewNow(places).catch(showError);
  };
  return (
    <div className="agents__look">
      <span className="account__status" role="status">
        {isAsking ? t().session.states.checking : at > 0 && words.checkedAt(time().format(at))}
      </span>
      <button type="button" className="button" disabled={isAsking} onClick={refresh}>
        {words.refresh}
      </button>
    </div>
  );
}

function Details({ app, shown, onShow }: Omit<AgentProps, "provider">) {
  if (shown === "add") return <AddPart onShow={onShow} />;
  const account = "accountId" in shown ? app.accounts.find(({ id }) => id === shown.accountId) : undefined;
  if (account) return <AccountDetails key={account.id} account={account} onShow={onShow} />;
  const wanted = "agent" in shown ? shown.agent : undefined;
  // An agent or an account may have been taken off the list.
  const provider = allAgents().find((id) => id === wanted) ?? allAgents()[0];
  return <AgentDetails key={provider} {...{ app, provider, onShow }} />;
}

/** The only place where agents and their accounts are managed: all of them at the left, the chosen one beside them. */
export function Agents() {
  const app = useView((view) => view.app);
  const [shown, setShown] = useState<Shown>({ agent: allAgents()[0] });
  if (!app) return null;
  return (
    <div className="agents">
      <div className="agents__side">
        <ul className="agents__list" aria-label={t().settings.items.agents}>
          {allAgents().map((provider) => (
            <AgentEntry key={provider} {...{ app, provider, shown }} onShow={setShown} />
          ))}
        </ul>
        <button
          type="button"
          className="agents__entry"
          aria-current={shown === "add" || undefined}
          onClick={() => setShown("add")}
        >
          <Icon name="plus" />
          <span className="agents__name">{t().settings.agents.add}</span>
        </button>
        <Refresh app={app} />
      </div>
      <div className="agents__details">
        <Details {...{ app, shown }} onShow={setShown} />
      </div>
    </div>
  );
}

/** What the search finds the page by: it draws nothing of it. */
export function agentWords(): string[] {
  const { agents, own } = t().settings;
  const { newNameHint, findExisting, takeOff, loginAgain } = t().profiles;
  const { accounts = [] } = useView.getState().app ?? {};
  return [
    ...allAgents().flatMap((id) => [aboutAgent(id).name, aboutAgent(id).longName, ...Object.values(namesOfModes(id))]),
    ...accounts.map(({ name }) => name),
    ...[agents.offered, agents.offeredHint, agents.systems, agents.newChats, agents.newChatsHint, agents.refresh],
    ...[agents.sign, agents.letters, agents.usualColor, agents.folder, agents.byCommand, agents.byCommandHint],
    ...[t().chat.permissions, t().chat.model, "Effort", own.name, own.command, own.inTerminal],
    ...[t().session.login, t().session.install, newNameHint, findExisting, takeOff, loginAgain],
  ];
}
