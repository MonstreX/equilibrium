import type { SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { type FormEvent, useState } from "react";
import { envName } from "../accounts";
import { useStates } from "../agent-checks";
import { canWork, firstChoice, keyOfWorker, type Worker, workersIn } from "../choices";
import { Icon } from "../icons/Icon";
import { loginFor } from "../login";
import { inReach, isAway } from "../machines";
import { openNew } from "../sessions";
import { showError } from "../state";
import { ViewChoice } from "./ViewChoice";
import { AddFirst, WorkerList } from "./Workers";

interface Props {
  app: AppState;
  /** The project to begin with. */
  projectId?: string;
  onClose(): void;
}

/** Chooses who works in a new session, and whether in a chat or in a terminal. */
export function NewSession({ app, projectId, onClose }: Props) {
  const reached = inReach(app);
  const [wanted, setWanted] = useState(projectId ?? app.activeProjectId);
  // Never another one in its place: that is on another computer.
  const gone = app.projects.find(({ id, inactive }) => id === wanted && !inactive && isAway(id));
  const active = gone ? [gone, ...reached] : reached;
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
      {gone ? (
        <p className="remark">{t().machines.notConnected(envName(gone.env))}</p>
      ) : (
        <Steps key={project.id} {...{ app, project, onClose }} />
      )}
    </>
  );
}

interface StepProps {
  app: AppState;
  project: Project;
  onClose(): void;
}

/** Who works, or first a new account for it. */
function Steps(props: StepProps) {
  const [adding, setAdding] = useState<SessionView>();
  if (!adding) return <Choice {...props} onAdd={setAdding} />;
  const { project, onClose } = props;
  return <AddFirst {...{ project, onClose }} view={adding} onBack={() => setAdding(undefined)} />;
}

interface ChoiceProps extends StepProps {
  /** Wants another account, for a session in this view. */
  onAdd(view: SessionView): void;
}

function Choice({ app, project, onClose, onAdd }: ChoiceProps) {
  const [chosen, setChosen] = useState<string>();
  const [chosenView, setView] = useState<SessionView>();
  const workers = workersIn(app, project);
  const checkOf = useStates(project, workers);
  const first = firstChoice(app, project, checkOf);
  const worker = workers.find((one) => keyOfWorker(one) === chosen) ?? first.worker;
  const view = chosenView ?? first.view;
  const login = (one: Worker) => {
    onClose();
    loginFor(project, one, view).catch(showError);
  };
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (!worker || !canWork(checkOf(worker))) return;
    onClose();
    openNew(project, { ...worker, view }).catch(showError);
  };
  return (
    <form className="form" noValidate onSubmit={open}>
      <WorkerList {...{ workers, checkOf }} chosen={worker} onChoose={setChosen} onLogin={login} />
      <div className="session__way">
        <button type="button" className="button" onClick={() => onAdd(view)}>
          {t().session.addAccount}
        </button>
        <span className="session__end">
          <ViewChoice value={view} onChange={setView} />
          <button
            type="submit"
            className="button button--main session__go"
            disabled={!worker || !canWork(checkOf(worker))}
          >
            <Icon name={view} />
            {t().words.open}
          </button>
        </span>
      </div>
    </form>
  );
}
