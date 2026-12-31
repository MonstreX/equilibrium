import { MACHINE_STEPS, type MachineProgress } from "@shared/machines";
import { t } from "@shared/texts";
import { Icon } from "../icons/Icon";

const megabytes = (bytes: number): number => Math.round(bytes / 1_000_000);

/** How much of how much, or nothing for a step whose bytes nobody counts. */
function amountOf({ done, all }: MachineProgress): string {
  if (done === undefined) return "";
  return t().servers.amount(megabytes(done), all === undefined ? undefined : megabytes(all));
}

/** The present step in one line, where there is no room for all. */
export function StepLine({ progress }: { progress: MachineProgress }) {
  const amount = amountOf(progress);
  return (
    // Not read out again and again while the numbers grow.
    <p className="remark" aria-live="off">
      {t().servers.steps[progress.step]}
      {amount && `: ${amount}`}
    </p>
  );
}

const stateOf = (index: number, now: number) => {
  if (index < now) return "completed";
  return index === now ? "in_progress" : "pending";
};

/** All steps until a server is connected: those that are done, the present one and those to come. */
export function ServerSteps({ progress }: { progress: MachineProgress }) {
  const now = MACHINE_STEPS.indexOf(progress.step);
  const { done, all } = progress;
  return (
    <>
      <p className="visually-hidden" role="status">
        {t().servers.steps[progress.step]}
      </p>
      <ol className="steps tasks__list--works">
        {MACHINE_STEPS.map((step, index) => {
          const state = stateOf(index, now);
          const words = t().servers.steps[step];
          return (
            <li
              key={step}
              className={`tasks__task tasks__task--${state}`}
              aria-current={index === now ? "step" : undefined}
            >
              <span className="tasks__sign">{index < now && <Icon name="check" />}</span>
              <div className="steps__step">
                <span>
                  {words}
                  <span className="visually-hidden">, {t().chat.taskStates[state]}</span>
                </span>
                {index === now && done !== undefined && (
                  <>
                    <progress className="update__progress" aria-label={words} max={all} value={all && done} />
                    <span className="remark">{amountOf(progress)}</span>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
