import { accountFor, canSwitch } from "@shared/accounts";
import { isServer } from "@shared/env";
import { t } from "@shared/texts";
import type { AppState, Project, TerminalTab } from "@shared/types";
import { type FormEvent, useState } from "react";
import { switchAccount } from "../accounts";
import { useStates } from "../agent-checks";
import { canWork, keyOfWorker, type Worker, workersIn, workersOf } from "../choices";
import { loginFor } from "../login";
import { showError, useView } from "../state";
import { canHandOver } from "./ConversationItems";
import { AddFirst, WorkerList } from "./Workers";

export type AgentTab = TerminalTab & { agent: NonNullable<TerminalTab["agent"]> };

/** A terminal that was opened for an agent. An ordinary one has neither agent nor account to choose. */
export const isAgentTab = (tab: { kind: string } | undefined): tab is AgentTab =>
  tab?.kind === "terminal" && (tab as TerminalTab).agent !== undefined;

interface Props {
  app: AppState;
  tab: AgentTab;
  onClose(): void;
}

export function TabSession(props: Props) {
  const { app, tab, onClose } = props;
  const [adding, setAdding] = useState(false);
  const project = app.projects.find(({ id }) => id === tab.projectId);
  if (!project) return null;
  if (!adding) return <Choice {...props} project={project} onAdd={() => setAdding(true)} />;
  const back = { tabId: tab.id, provider: tab.agent.provider };
  return <AddFirst {...{ project, back, onClose }} view="terminal" onBack={() => setAdding(false)} />;
}

/** Who goes on with the session of a terminal: another account at once, another agent by a file. */
function Choice({ app, project, tab, onClose, onAdd }: Props & { project: Project; onAdd(): void }) {
  const { provider, sessionId } = tab.agent;
  const [chosen, setChosen] = useState<string>();
  const others = workersIn(app, project).filter((one) => one.provider !== provider);
  // Without a number nothing has been said yet that could be handed over, and on a server that is not possible yet.
  const mayHandOver = sessionId !== undefined && !isServer(project.env) && canHandOver(app);
  const workers = [...workersOf(app, project, provider), ...(mayHandOver ? others : [])];
  const checkOf = useStates(project, workers);
  const current: Worker = { provider, account: accountFor(app, tab, provider) };
  const worker = workers.find((one) => keyOfWorker(one) === chosen) ?? current;
  const isOther = worker.provider !== provider;
  const login = (one: Worker) => {
    onClose();
    loginFor(project, one, "terminal", one.provider === provider ? tab.id : undefined).catch(showError);
  };
  const handOver = () => {
    const { env, path: folder } = project;
    const past = { projectId: project.id, env, folder, provider, sessionId: sessionId ?? "", title: tab.title };
    const to = { provider: worker.provider, accountId: worker.account?.id };
    useView.setState(({ session }) => ({ session: session && { ...session, handOver: { past, to } } }));
  };
  const change = (event: FormEvent) => {
    event.preventDefault();
    if (keyOfWorker(worker) === keyOfWorker(current) || !canWork(checkOf(worker))) return;
    if (isOther) return handOver();
    onClose();
    // It has ended, or another one was started there while this window was open.
    if (!canSwitch(tab, project.id, provider)) return showError(new Error(t().past.cannotSwitch(tab.title)));
    if (worker.account) switchAccount(project, worker.account, tab.id).catch(showError);
  };
  return (
    <form className="form" noValidate onSubmit={change}>
      <WorkerList {...{ workers, checkOf }} chosen={worker} onChoose={setChosen} onLogin={login} />
      <p className="remark">{isOther ? t().session.byFile : t().session.sameSession}</p>
      <div className="session__way">
        <button type="button" className="button" onClick={onAdd}>
          {t().session.addAccount}
        </button>
        <span className="session__end">
          <button
            type="submit"
            className="button button--main"
            disabled={keyOfWorker(worker) === keyOfWorker(current) || !canWork(checkOf(worker))}
          >
            {isOther ? t().session.handOver : t().session.change}
          </button>
        </span>
      </div>
    </form>
  );
}
