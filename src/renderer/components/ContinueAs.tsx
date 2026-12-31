import { aboutAgent } from "@shared/agents";
import type { SavedSession } from "@shared/api";
import type { SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { useChecks, useRenewedChecks } from "../agent-checks";
import { type Chosen, canWork, keyOfWorker, tellCheck, type Way, type Worker, workersIn } from "../choices";
import { Icon } from "../icons/Icon";
import { canHandOver } from "./ConversationItems";
import { useNow } from "./UsageView";
import { ViewChoice } from "./ViewChoice";

interface Props {
  app: AppState;
  one: SavedSession;
  project: Project | undefined;
  way: Way;
  /** The conversation takes the place of a chat, so it stays with its agent and in a chat. */
  isInPlace: boolean;
  onChange(chosen: Chosen): void;
}

/** The words of the button say what will happen. */
export function actionOf(one: SavedSession, { tab, worker, isUsual }: Way): string {
  if (worker.provider !== one.provider) return t().session.handOver;
  return tab && isUsual ? t().session.showTab : t().past.goOn;
}

/** The accounts of the agent, and those who could get the work instead. */
function WorkerSelect({ app, one, project, way, isInPlace, onChange }: Props) {
  const checkOf = useChecks(one.env);
  const now = useNow();
  const workers = workersIn(app, project ?? one);
  useRenewedChecks(one.env, workers);
  const own = workers.filter(({ provider }) => provider === one.provider);
  const isChosen = (worker: Worker) => keyOfWorker(worker) === keyOfWorker(way.worker);
  // The chosen one stays also when its check has said that it cannot work.
  const isOffered = (worker: Worker) =>
    worker.provider !== one.provider && (canWork(checkOf(worker)) || isChosen(worker));
  const others = isInPlace || !canHandOver(app, one.env) ? [] : workers.filter(isOffered);
  const optionsOf = (some: Worker[]) =>
    some.map((worker) => {
      const { text, isWarning } = tellCheck(checkOf(worker), app.limits[worker.account?.id ?? ""], now);
      const name = [aboutAgent(worker.provider).name, worker.account?.name].filter(Boolean).join(", ");
      return (
        <option key={keyOfWorker(worker)} value={keyOfWorker(worker)}>
          {isWarning ? `${name} (${text})` : name}
        </option>
      );
    });
  return (
    <select
      className="field"
      aria-label={t().session.worker}
      value={keyOfWorker(way.worker)}
      onChange={({ target }) => onChange({ worker: workers.find((worker) => keyOfWorker(worker) === target.value) })}
    >
      {/* The user may have switched the agent off. */}
      {![...own, ...others].some(isChosen) && optionsOf([way.worker])}
      {optionsOf(own)}
      {others.length > 0 && <optgroup label={t().session.handOverTo}>{optionsOf(others)}</optgroup>}
    </select>
  );
}

/** Below the list: under which account the chosen conversation goes on, in a chat or in a terminal. */
export function ContinueAs(props: Props) {
  const { one, way, isInPlace, onChange } = props;
  const isHandedOver = way.worker.provider !== one.provider;
  // An open one stays what it is; the menu of its tab changes that.
  const isFixed = (view: SessionView) =>
    way.tab ? view !== way.view : view === "terminal" && !aboutAgent(one.provider).resumesInTerminal;
  return (
    <div className="session__way">
      <WorkerSelect {...props} />
      <span className="session__end">
        {!isInPlace && !isHandedOver && (
          <ViewChoice value={way.view} disabled={isFixed} onChange={(view) => onChange({ view })} />
        )}
        <button type="submit" className="button button--main session__go">
          {!isHandedOver && <Icon name={way.view} />}
          {actionOf(one, way)}
        </button>
      </span>
    </div>
  );
}
