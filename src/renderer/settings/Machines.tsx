import type { Machine } from "@shared/machines";
import { t } from "@shared/texts";
import { useState } from "react";
import { IconButton } from "../components/IconButton";
import { AddServer, EditServer, ServerStage } from "../components/ServerDialogs";
import { isResting, removeServer, usePlace } from "../machines";
import { send, showError, useSettings } from "../state";

function Row({ machine, onEdit }: { machine: Machine; onEdit(): void }) {
  const { id, name, address } = machine;
  const { stage } = usePlace(id);
  const words = t().servers;
  const isOff = isResting(stage);
  const action = isOff ? words.connect : words.disconnect;
  return (
    <li className="server">
      <div className="form__line">
        <span className="form__site">
          {name} {address !== name && <code className="server__address">{address}</code>}
        </span>
        <button
          type="button"
          className="button"
          aria-label={`${action}: ${name}`}
          onClick={() => send(isOff ? "connectMachine" : "disconnectMachine", id)}
        >
          {action}
        </button>
        <IconButton icon="edit" label={`${t().words.edit}: ${name}`} title={words.change} onClick={onEdit} />
        <IconButton
          icon="trash"
          label={`${t().words.remove}: ${name}`}
          onClick={() => removeServer(machine).catch(showError)}
        />
      </div>
      <ServerStage id={id} />
    </li>
  );
}

/** Computers with Linux where the app has a core of its own (ADR-0015). */
export function Machines() {
  const { machines } = useSettings();
  const [isAdding, setAdding] = useState(false);
  const [editedId, setEdited] = useState<string>();
  const edited = machines.find(({ id }) => id === editedId);
  return (
    <>
      {machines.length === 0 && <p className="remark">{t().servers.none}</p>}
      {machines.length > 0 && (
        <ul className="servers">
          {machines.map((machine) => (
            <Row key={machine.id} machine={machine} onEdit={() => setEdited(machine.id)} />
          ))}
        </ul>
      )}
      <div className="form__line">
        <button type="button" className="button" onClick={() => setAdding(true)}>
          {t().servers.add}
        </button>
      </div>
      {isAdding && <AddServer onReady={() => setAdding(false)} onClose={() => setAdding(false)} />}
      {edited && <EditServer key={edited.id} machine={edited} onClose={() => setEdited(undefined)} />}
    </>
  );
}
