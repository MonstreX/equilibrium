import { t } from "@shared/texts";
import { isResting, usePlace } from "../machines";
import { send } from "../state";
import { ServerStage } from "./ServerDialogs";

/** Stages in which the app does something already. */
const BUSY = new Set(["connecting", "installing", "busy"]);

/** The server stays alone until the user connects it again, also after a restart of the app. */
const StopTrying = ({ machineId }: { machineId: string }) => (
  <button type="button" className="button" onClick={() => send("disconnectMachine", machineId)}>
    {t().servers.stopTrying}
  </button>
);

/** Above the tabs of a project whose server is being connected again: they are as they were, and only to be read. */
export function MachineParted({ machineId }: { machineId: string }) {
  const { name, stage } = usePlace(machineId);
  return (
    <section className="machine-parted" aria-label={t().servers.connection}>
      <p className="machine-parted__text" role="status">
        {t().servers.parted(name)}
      </p>
      {!BUSY.has(stage) && (
        <button type="button" className="button" onClick={() => send("connectMachine", machineId)}>
          {t().servers.connectNow}
        </button>
      )}
      <StopTrying machineId={machineId} />
    </section>
  );
}

/** In place of the tabs of a project whose server is not connected: why, and what can be done. */
export function MachineGone({ machineId }: { machineId: string }) {
  const { name, stage } = usePlace(machineId);
  return (
    <div className="hint">
      <div className="machine-gone">
        <p className="machine-gone__name">{name}</p>
        <ServerStage id={machineId} />
        {!BUSY.has(stage) && (
          <button type="button" className="button button--main" onClick={() => send("connectMachine", machineId)}>
            {isResting(stage) ? t().servers.connect : t().servers.connectNow}
          </button>
        )}
        {!isResting(stage) && <StopTrying machineId={machineId} />}
      </div>
    </div>
  );
}
