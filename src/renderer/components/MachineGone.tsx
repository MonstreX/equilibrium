import { t } from "@shared/texts";
import { usePlace } from "../machines";
import { send } from "../state";
import { ServerStage } from "./ServerDialogs";

/** Stages in which the app does something by itself, so there is nothing to click. */
const BUSY = new Set(["connecting", "installing"]);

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
            {t().servers.connect}
          </button>
        )}
      </div>
    </div>
  );
}
