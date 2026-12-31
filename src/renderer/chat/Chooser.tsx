import { accountFor } from "@shared/accounts";
import { aboutAgent, agentsOn } from "@shared/agents";
import type { SwitchHow } from "@shared/api";
import type { AgentCheck } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, AppState, ChatInfo, ChatTab, Project } from "@shared/types";
import { type RefObject, useRef, useState } from "react";
import { askTakeOver, switchChat, wasIn, whatItGets } from "../accounts";
import { useStates } from "../agent-checks";
import { canWork, keyOfWorker, tellCheck, type Worker, workersOf } from "../choices";
import { AccountSign } from "../components/AccountSign";
import { closeMenu, Menu, MenuGroup } from "../components/Menu";
import { NewAccount } from "../components/NewAccount";
import { ProviderIcon } from "../components/ProviderIcon";
import { UsageView, useNow } from "../components/UsageView";
import { Icon } from "../icons/Icon";
import { loginFor } from "../login";
import { isOnServer } from "../machines";
import { openOwn } from "../past";
import { bridge, send, showError, useView } from "../state";
import { DEFAULT_SIGN, UNKNOWN } from "./ChatOptions";
import { useChats } from "./store";

const signOf = ({ provider, account }: Worker) =>
  account ? <AccountSign account={account} /> : <ProviderIcon provider={provider} />;

interface ChoiceProps {
  name: string;
  isChosen: boolean;
  isDefault?: boolean;
  hint?: string;
  onChoose(): void;
}

/** The list stays open: an effort is often chosen right after the model. */
function Choice({ name, isChosen, isDefault, hint, onChoose }: ChoiceProps) {
  return (
    <button
      type="button"
      className="menu__item menu__action"
      aria-current={isChosen || undefined}
      title={[hint, isDefault && t().chat.isDefault].filter(Boolean).join(" · ") || undefined}
      onClick={onChoose}
    >
      <span className="menu__text">
        {name}
        {isDefault && <span className="composer__default">{DEFAULT_SIGN}</span>}
      </span>
      <span className="menu__mark">{isChosen && <Icon name="check" />}</span>
    </button>
  );
}

/** What the agent that runs now leaves to choose. */
export function Models({ info }: { info: ChatInfo }) {
  const { tabId, models, model, effort = "" } = info;
  const { efforts = info.efforts ?? [], defaultEffort } = models.find(({ id }) => id === model) ?? {};
  const change = (patch: { model?: string; effort?: string }) =>
    void bridge.invoke("chatConfigure", tabId, patch).catch(showError);
  // One that is in force, though the agent does not name it among its own.
  const levels = effort && !efforts.includes(effort) ? [effort, ...efforts] : efforts;
  return (
    <>
      {!info.hasNoModels && (
        <MenuGroup title={t().chat.model}>
          {models.length === 0 && <p className="menu__title">{model || UNKNOWN}</p>}
          {models.map(({ id, name, description, isDefault }) => (
            <Choice
              key={id}
              {...{ name, isDefault }}
              hint={description}
              isChosen={id === model}
              onChoose={() => change({ model: id })}
            />
          ))}
        </MenuGroup>
      )}
      {levels.length > 0 && (
        <MenuGroup title="Effort">
          {levels.map((id) => (
            <Choice
              key={id}
              name={id}
              isDefault={id === defaultEffort}
              isChosen={id === effort}
              onChoose={() => change({ effort: id })}
            />
          ))}
        </MenuGroup>
      )}
    </>
  );
}

interface RowProps {
  worker: Worker;
  check: AgentCheck | undefined;
  /** Works in the chat now. */
  isCurrent: boolean;
  /** The user has to say when it takes over. */
  isWanted: boolean;
  onChoose(): void;
  onLogin(): void;
}

function WorkerRow({ worker, check, isCurrent, isWanted, onChoose, onLogin }: RowProps) {
  const { provider, account } = worker;
  const limits = useView((view) => (account ? view.app?.limits[account.id] : undefined));
  const { text, isWarning } = tellCheck(check, limits, useNow());
  const { name, installPage } = aboutAgent(provider);
  const isReady = check?.state === "ready" && !isWarning;
  return (
    <div className="chooser__worker">
      <button
        type="button"
        className="menu__item menu__action"
        aria-current={isCurrent || undefined}
        aria-pressed={isWanted}
        disabled={!isCurrent && !canWork(check)}
        onClick={onChoose}
      >
        <span className="menu__icon">{signOf(worker)}</span>
        <span className="menu__text">{account?.name ?? name}</span>
        {isReady && account ? (
          <UsageView accountId={account.id} />
        ) : (
          <span className={`worker__state${isWarning ? " worker__state--warning" : ""}`} title={check?.reason}>
            {text}
          </span>
        )}
        <span className="menu__mark">{isCurrent && <Icon name="check" />}</span>
      </button>
      {check?.state === "loggedOut" && (
        <button type="button" className="button" onClick={onLogin}>
          {t().session.login}
        </button>
      )}
      {check?.state === "missing" && installPage && (
        <button type="button" className="button" onClick={() => send("openLink", installPage)}>
          {t().session.install}
        </button>
      )}
    </div>
  );
}

interface BodyProps {
  app: AppState;
  project: Project;
  tab: ChatTab;
  info: ChatInfo;
}

/** What a click on another account or agent does: at once if the agent rests, otherwise the user says when. */
function useSwitch({ project, tab }: BodyProps, body: RefObject<HTMLDivElement | null>) {
  const [wanted, setWanted] = useState<Worker>();
  const rests = useView(({ tabStates }) => !["working", "attention", "background"].includes(tabStates[tab.id]));
  const close = () => body.current && closeMenu(body.current);
  const change = (worker: Worker, how?: SwitchHow) => {
    close();
    switchChat(project, tab.id, worker, how).catch(showError);
  };
  // To another agent something is told, and the user hears of it before.
  const isSaid = useChats(({ chats }) => chats[tab.id]?.items.some(({ type }) => type === "user") ?? false);
  const choose = (worker: Worker, isCurrent: boolean) => {
    if (isCurrent) {
      setWanted(undefined);
      if (tab.switchTo) send("chatStay", tab.id);
    } else if (rests && !(isSaid && whatItGets(tab, worker.provider))) change(worker);
    else setWanted(worker);
  };
  return { wanted, rests, isSaid, choose, change, close };
}

interface WhenProps {
  tab: ChatTab;
  wanted: Worker;
  rests: boolean;
  onChange(how: SwitchHow): void;
  /** Goes to what the agent has talked about in other chats. */
  onOpenOwn(): void;
}

/** What the user has to know or to decide before somebody else takes over. */
function When({ tab, wanted, rests, onChange, onOpenOwn }: WhenProps) {
  const { stillWorks, later, change, openOwn } = t().chooser;
  const agent = aboutAgent(wanted.provider).name;
  const about = whatItGets(tab, wanted.provider);
  const words = [rests ? "" : stillWorks(wanted.account?.name ?? agent), about].filter(Boolean).join(" ");
  return (
    <div className="chooser__when">
      <p>{words}</p>
      <div className="chooser__ways">
        <button type="button" className="button button--main" onClick={() => onChange(rests ? {} : { later: true })}>
          {rests ? change : later}
        </button>
        {!rests && (
          <button type="button" className="button" onClick={() => onChange({ stop: true })}>
            {t().switching.busyAction}
          </button>
        )}
        {about && !wasIn(tab, wanted.provider) && !isOnServer(tab.projectId) && (
          <button type="button" className="button" onClick={onOpenOwn}>
            {openOwn(agent)}
          </button>
        )}
      </div>
    </div>
  );
}

function Body(props: BodyProps) {
  const { app, project, tab, info } = props;
  const body = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const { wanted, rests, isSaid, choose, change, close } = useSwitch(props, body);
  const agents = [...new Set([tab.provider, ...agentsOn(app.settings)])];
  const workers = agents.flatMap((provider) => workersOf(app, project, provider));
  const checkOf = useStates(project, workers);
  const current = accountFor(app, tab, tab.provider)?.id;
  const login = async (worker: Worker) => {
    close();
    const isTold = isSaid && whatItGets(tab, worker.provider);
    if (!isTold || (await askTakeOver(tab, worker.provider))) await loginFor(project, worker, "chat", tab.id);
  };
  // The user may have closed the list while the profile was being made.
  const added = (account: Account) => body.current && login({ provider: account.provider, account }).catch(showError);
  const row = (worker: Worker) => {
    const isCurrent = worker.provider === tab.provider && worker.account?.id === current;
    return (
      <WorkerRow
        key={keyOfWorker(worker)}
        {...{ worker, isCurrent }}
        check={checkOf(worker)}
        isWanted={wanted !== undefined && keyOfWorker(worker) === keyOfWorker(wanted)}
        onChoose={() => choose(worker, isCurrent)}
        onLogin={() => login(worker).catch(showError)}
      />
    );
  };
  const ids = workers.flatMap(({ account }) => account?.id ?? []);
  if (adding) {
    return (
      <div ref={body} className="chooser__add">
        <NewAccount env={project.env} onAdded={added}>
          <button type="button" className="button" onClick={() => setAdding(false)}>
            {t().session.back}
          </button>
        </NewAccount>
      </div>
    );
  }
  return (
    <div ref={body}>
      <div className="chooser__columns">
        <div>
          {agents.map((provider) => (
            <MenuGroup key={provider} title={aboutAgent(provider).longName}>
              {workers.filter((worker) => worker.provider === provider).map(row)}
            </MenuGroup>
          ))}
          <MenuGroup>
            <button type="button" className="menu__item menu__action" onClick={() => setAdding(true)}>
              <span className="menu__icon">
                <Icon name="plus" />
              </span>
              <span className="menu__text">{t().session.addAccount}</span>
            </button>
            {ids.length > 0 && (
              <button
                type="button"
                className="menu__item menu__action"
                onClick={() => send("refreshLimits", ids, true)}
              >
                <span className="menu__icon">
                  <Icon name="refresh" />
                </span>
                <span className="menu__text">{t().chooser.refreshLimits}</span>
              </button>
            )}
          </MenuGroup>
        </div>
        <div>
          <Models info={info} />
        </div>
      </div>
      {wanted && (
        <When
          {...{ tab, wanted, rests }}
          onChange={(how) => change(wanted, how)}
          onOpenOwn={() => {
            close();
            openOwn(project.id, wanted.provider).catch(showError);
          }}
        />
      )}
    </div>
  );
}

/** Who answers in this chat, and with which model. */
export function Chooser({ tab, info }: { tab: ChatTab; info: ChatInfo }) {
  const app = useView((view) => view.app);
  const project = app?.projects.find(({ id }) => id === tab.projectId);
  if (!app || !project) return null;
  const { provider } = tab;
  const account = accountFor(app, tab, provider);
  const model = info.models.find(({ id }) => id === info.model)?.name ?? info.model;
  const words = [aboutAgent(provider).name, account?.name, model, info.effort].filter(Boolean).join(", ");
  const sign = (
    <>
      {signOf({ provider, account })}
      <span className="composer__chosen">{words}</span>
      <span className="chooser__arrow" aria-hidden="true">
        ▼
      </span>
    </>
  );
  return (
    <Menu
      label={`${t().chooser.label}: ${words}`}
      className="composer__select chooser__open"
      look="menu chooser"
      icon={sign}
    >
      <Body {...{ app, project, tab, info }} />
    </Menu>
  );
}

/** Above the input field, as long as somebody else waits for the end of the answer. */
export function SwitchNext({ tab, project }: { tab: ChatTab; project: Project }) {
  const account = useView(({ app }) => app?.accounts.find(({ id }) => id === tab.switchTo?.accountId));
  if (!tab.switchTo) return null;
  const { provider } = tab.switchTo;
  const who = [aboutAgent(provider).name, account?.name].filter(Boolean).join(", ");
  return (
    <section className="chat__next" aria-label={t().chooser.label}>
      <span>{t().chooser.next(who)}</span>
      <button
        type="button"
        className="button"
        onClick={() => switchChat(project, tab.id, { provider, account }, { stop: true }).catch(showError)}
      >
        {t().switching.busyAction}
      </button>
      <button type="button" className="button" onClick={() => send("chatStay", tab.id)}>
        {t().words.cancel}
      </button>
    </section>
  );
}
