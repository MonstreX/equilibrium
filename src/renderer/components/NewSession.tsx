import { aboutAgent } from "@shared/agents";
import type { AgentCheck, SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useChecks, useRenewedChecks } from "../agent-checks";
import { canWork, firstChoice, keyOfWorker, tellCheck, type Worker, workersIn } from "../choices";
import { openNew } from "../sessions";
import { bridge, send, showError, useView } from "../state";
import { AccountSign } from "./AccountSign";
import { ProviderIcon } from "./ProviderIcon";
import { UsageView, useNow } from "./UsageView";
import { ViewChoice } from "./ViewChoice";

interface RowProps {
  worker: Worker;
  check: AgentCheck | undefined;
  isChosen: boolean;
  /** Of the group of radio buttons. */
  group: string;
  onChoose(): void;
  onLogin(): void;
}

function WorkerRow({ worker, check, isChosen, group, onChoose, onLogin }: RowProps) {
  const { provider, account } = worker;
  const limits = useView((view) => (account ? view.app?.limits[account.id] : undefined));
  const { text, isWarning } = tellCheck(check, limits, useNow());
  const { longName, installPage } = aboutAgent(provider);
  return (
    <li className="worker">
      <label className="worker__choice">
        <input
          type="radio"
          name={group}
          checked={isChosen}
          disabled={!canWork(check)}
          data-first-focus={isChosen || undefined}
          onChange={onChoose}
        />
        <ProviderIcon provider={provider} />
        <span className="worker__agent">{longName}</span>
        <span className="worker__names">
          {account && <AccountSign account={account} />}
          <span className="worker__account">{account?.name}</span>
        </span>
        <span className={`worker__state${isWarning ? " worker__state--warning" : ""}`} title={check?.reason}>
          {text}
        </span>
        {account && canWork(check) && <UsageView accountId={account.id} />}
      </label>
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
    </li>
  );
}

interface Props {
  app: AppState;
  /** The project to begin with. */
  projectId?: string;
  onClose(): void;
}

/** Chooses who works in a new session, and whether in a chat or in a terminal. */
export function NewSession({ app, projectId, onClose }: Props) {
  const active = app.projects.filter(({ inactive }) => !inactive);
  const [wanted, setWanted] = useState(projectId ?? app.activeProjectId);
  const project = active.find(({ id }) => id === wanted) ?? active[0];
  if (!project) return <p className="remark">{t().project.noneYet}</p>;
  return (
    <>
      {active.length > 1 && (
        <label className="form__row session__project">
          {t().past.project}
          <select className="field" value={project.id} onChange={({ target }) => setWanted(target.value)}>
            {active.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Choice key={project.id} {...{ app, project, onClose }} />
    </>
  );
}

interface ChoiceProps {
  app: AppState;
  project: Project;
  onClose(): void;
}

/** The limits of these accounts are brought up to date, too. */
function useStates(project: Project, workers: Worker[]) {
  useRenewedChecks(project.env, workers);
  const ids = workers.flatMap(({ account }) => account?.id ?? []).join(" ");
  useEffect(() => {
    if (ids) send("refreshLimits", ids.split(" "));
  }, [ids]);
  return useChecks(project.env);
}

/** A field that cannot be used any more has no focus: the check may have said so of the one that had it. */
function useKeptFocus(chosen: string | undefined) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const isLost = document.activeElement?.matches("body, dialog, :disabled") ?? true;
    if (chosen && isLost) list.current?.querySelector<HTMLElement>("[data-first-focus]")?.focus();
  }, [chosen]);
  return list;
}

function Choice({ app, project, onClose }: ChoiceProps) {
  const group = useId();
  const [chosen, setChosen] = useState<string>();
  const [chosenView, setView] = useState<SessionView>();
  const workers = workersIn(app, project);
  const checkOf = useStates(project, workers);
  const first = firstChoice(app, project, checkOf);
  const worker = workers.find((one) => keyOfWorker(one) === chosen) ?? first.worker;
  const view = chosenView ?? first.view;
  const list = useKeptFocus(worker && keyOfWorker(worker));
  const login = async ({ provider, account }: Worker) => {
    onClose();
    // Without any account the agent itself asks for the login when it starts.
    await (account
      ? bridge.invoke("loginAccount", account.id, project.id)
      : bridge.invoke("openTerminal", project.id, { agent: provider }));
    await bridge.invoke("setActiveProject", project.id);
  };
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (!worker || !canWork(checkOf(worker))) return;
    onClose();
    openNew(project, { ...worker, view }).catch(showError);
  };
  return (
    <form className="form" noValidate onSubmit={open}>
      <ul ref={list} className="folder-list worker-list" aria-label={t().session.worker}>
        {workers.map((one) => (
          <WorkerRow
            key={keyOfWorker(one)}
            worker={one}
            check={checkOf(one)}
            isChosen={worker !== undefined && keyOfWorker(one) === keyOfWorker(worker)}
            group={group}
            onChoose={() => setChosen(keyOfWorker(one))}
            onLogin={() => login(one).catch(showError)}
          />
        ))}
      </ul>
      <div className="session__way">
        <button
          type="button"
          className="button"
          onClick={() => useView.setState({ session: null, settingsPage: "accounts" })}
        >
          {t().session.addAccount}
        </button>
        <span className="session__end">
          <ViewChoice value={view} onChange={setView} />
          <button type="submit" className="button button--main" disabled={!worker || !canWork(checkOf(worker))}>
            {t().words.open}
          </button>
        </span>
      </div>
    </form>
  );
}
