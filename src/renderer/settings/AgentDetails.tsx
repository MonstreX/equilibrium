import { aboutAgent, allAgents, type ProviderId } from "@shared/agents";
import { ownProjects } from "@shared/machines";
import { t } from "@shared/texts";
import type { AppState, EnvId } from "@shared/types";
import { envName } from "../accounts";
import { useCheck, useVersion } from "../agent-checks";
import { type Told, tellCheck, workersOf } from "../choices";
import { ProviderIcon } from "../components/ProviderIcon";
import { bridge, changeSettings, send, useSettings } from "../state";
import type { Shown } from "./Agents";
import { NewChats, withoutNewChats } from "./NewChats";

/** Where an agent may work: this computer, and the systems of its accounts and of the projects. */
export const systemsOf = ({ accounts, projects }: AppState, provider: ProviderId): EnvId[] => [
  ...new Set([
    bridge.host,
    ...accounts.filter((account) => account.provider === provider).map(({ env }) => env),
    ...ownProjects(projects).map(({ env }) => env),
  ]),
];

function SystemRow({ app, env, provider }: { app: AppState; env: EnvId; provider: ProviderId }) {
  const [worker] = workersOf(app, { env }, provider);
  const check = useCheck(env, worker);
  const version = useVersion(env, provider);
  const words = t().settings.agents;
  // Whether an account is logged in stands beside the account.
  const isThere = worker.account && (check?.state === "ready" || check?.state === "loggedOut");
  const told: Told = isThere ? { text: words.installed, isWarning: false } : tellCheck(check, undefined, 0);
  const { installPage } = aboutAgent(provider);
  return (
    <li className="agents__system">
      <span className="agents__name">{envName(env)}</span>
      <span className={`worker__state${told.isWarning ? " worker__state--warning" : ""}`} title={check?.reason}>
        {[told.text, version && words.version(version)].filter(Boolean).join(" · ")}
      </span>
      {check?.state === "missing" && installPage && (
        <button type="button" className="button" onClick={() => send("openLink", installPage)}>
          {t().session.install}
        </button>
      )}
      {check?.state === "loggedOut" && !worker.account && (
        <button type="button" className="button button--main" onClick={() => send("openLogin", env, { provider })}>
          {t().session.login}
        </button>
      )}
    </li>
  );
}

/** Only one the user has added has them. Its tabs stay when it is taken off the list. */
function OwnCommands({ provider, onShow }: Omit<Props, "app">) {
  const { ownAgents, agentsOff, newChats } = useSettings();
  const own = ownAgents.find(({ id }) => id === provider);
  if (!own) return null;
  const remove = () => {
    changeSettings({
      ownAgents: ownAgents.filter(({ id }) => id !== provider),
      agentsOff: agentsOff.filter((id) => id !== provider),
      newChats: withoutNewChats(newChats, provider),
    });
    onShow({ agent: allAgents()[0] });
  };
  const words = t().settings.own;
  return (
    <>
      <dl className="agents__facts">
        <dt>{words.command}</dt>
        <dd>
          <code>{own.command}</code>
        </dd>
        {own.inTerminal && (
          <>
            <dt>{words.inTerminal}</dt>
            <dd>
              <code>{own.inTerminal}</code>
            </dd>
          </>
        )}
      </dl>
      <div>
        <button type="button" className="button" aria-label={`${t().words.remove}: ${own.name}`} onClick={remove}>
          {t().words.remove}
        </button>
      </div>
    </>
  );
}

interface Props {
  app: AppState;
  provider: ProviderId;
  onShow(shown: Shown): void;
}

/** One agent: whether it is offered, where it is installed, and what its new chats begin with. */
export function AgentDetails({ app, provider, onShow }: Props) {
  const { agentsOff } = useSettings();
  const { longName } = aboutAgent(provider);
  const words = t().settings.agents;
  const isOn = !agentsOff.includes(provider);
  const turn = (on: boolean) => {
    const others = agentsOff.filter((off) => off !== provider);
    changeSettings({ agentsOff: on ? others : [...others, provider] });
  };
  return (
    <section className="agents__one" aria-label={longName}>
      <h4 className="agents__title">
        <ProviderIcon provider={provider} />
        {longName}
      </h4>
      <label className="form__check">
        <input type="checkbox" checked={isOn} onChange={({ target }) => turn(target.checked)} />
        {words.offered}
      </label>
      <p className="setting__hint">{words.offeredHint}</p>
      {isOn && (
        <>
          <h5 className="agents__part">{words.systems}</h5>
          <ul>
            {systemsOf(app, provider).map((env) => (
              <SystemRow key={env} {...{ app, env, provider }} />
            ))}
          </ul>
        </>
      )}
      <NewChats known={app.agentChoices[provider]} provider={provider} />
      <OwnCommands {...{ provider, onShow }} />
    </section>
  );
}
