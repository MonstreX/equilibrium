import type { Machine } from "@shared/machines";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type FormEvent, useRef, useState } from "react";
import { connectServer, dropServer, envOfServer, isResting, keepServer, usePlace } from "../machines";
import { send, showError } from "../state";
import { Modal } from "./Dialogs";
import { type Draft, EMPTY_DRAFT, ServerFields, serverFrom } from "./ServerForm";
import { ServerSteps, StepLine } from "./ServerSteps";

/** What the app is doing with a server, or why it could not connect. */
export function ServerStage({ id }: { id: string }) {
  const { stage, problem, progress } = usePlace(id);
  return (
    <div role="status" className="server-stage">
      <p>{t().servers.stages[stage]}</p>
      {progress && <StepLine progress={progress} />}
      {problem && <p className="remark remark--error server-problem">{problem}</p>}
      {stage === "busy" && (
        <>
          <p className="remark">{t().servers.busy}</p>
          <button type="button" className="button" onClick={() => send("replaceCore", id)}>
            {t().servers.endNow}
          </button>
        </>
      )}
    </div>
  );
}

/** All steps while the server is being connected, otherwise how it stands. */
function ServerWay({ id, isWanted }: { id: string; isWanted: boolean }) {
  const { stage, progress } = usePlace(id);
  // Until the connection begins, the reason of the last failure would still be there.
  const isBeginning = isWanted && isResting(stage);
  if (isBeginning) return <ServerSteps progress={{ step: "login" }} />;
  return progress ? <ServerSteps progress={progress} /> : <ServerStage id={id} />;
}

interface AddProps {
  /** It is connected, and its folders can be looked at. */
  onReady(env: EnvId): void;
  onClose(): void;
}

/** Adds a server. It stays in the list only if the connection has worked. */
export function AddServer({ onReady, onClose }: AddProps) {
  const [id] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [isBusy, setBusy] = useState(false);
  const [hasTried, setTried] = useState(false);
  const isKept = useRef(false);
  const { stage } = usePlace(id);
  const machine = serverFrom(id, draft);

  const connect = async (one: Machine) => {
    isKept.current = true;
    await keepServer(one);
    setTried(true);
    if (await connectServer(id)) onReady(envOfServer(id));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!machine || isBusy) return;
    setBusy(true);
    connect(machine)
      .catch(showError)
      .finally(() => setBusy(false));
  };
  const close = () => {
    if (isKept.current && stage !== "online") dropServer(id);
    onClose();
  };
  if (isBusy && hasTried) {
    return (
      <Modal key="way" title={t().servers.connecting(machine?.name ?? "")} onClose={close}>
        <ServerWay id={id} isWanted />
        <div className="modal__buttons">
          <button type="button" className="button" onClick={close}>
            {t().words.cancel}
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal key="form" title={t().servers.title} onClose={close}>
      <form className="form" noValidate onSubmit={submit}>
        <ServerFields draft={draft} onChange={setDraft} />
        {hasTried ? <ServerStage id={id} /> : <p className="remark">{t().servers.install}</p>}
        <div className="modal__buttons">
          <button type="button" className="button" onClick={close}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main" disabled={!machine || isBusy}>
            {t().servers.connect}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Changes a server that is there; with another way to it the app connects anew. */
export function EditServer({ machine, onClose }: { machine: Machine; onClose(): void }) {
  const { id, name, address, login, keyFile = "" } = machine;
  const [draft, setDraft] = useState<Draft>({ name, address, login, keyFile });
  const { stage } = usePlace(id);
  const changed = serverFrom(id, draft);
  const save = async (one: Machine) => {
    await keepServer(one);
    onClose();
    const isSameWay = one.address === address && one.login === login && one.keyFile === machine.keyFile;
    // One that rests because the user wants it to goes on resting.
    if (!isSameWay && stage !== "off") await connectServer(id);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changed) save(changed).catch(showError);
  };
  return (
    <Modal title={t().servers.edit} onClose={onClose}>
      <form className="form" noValidate onSubmit={submit}>
        <ServerFields draft={draft} onChange={setDraft} />
        <div className="modal__buttons">
          <button type="button" className="button" onClick={onClose}>
            {t().words.cancel}
          </button>
          <button type="submit" className="button button--main" disabled={!changed}>
            {t().words.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface WaitProps {
  id: string;
  /** The app is asked to connect it and has not said yet whether that has worked. */
  isWanted: boolean;
  onAgain(): void;
  onClose(): void;
}

/** Until a server that is in the list already is connected. */
export function WaitForServer({ id, isWanted, onAgain, onClose }: WaitProps) {
  const { name, stage } = usePlace(id);
  return (
    <Modal title={t().servers.connecting(name)} onClose={onClose}>
      <ServerWay id={id} isWanted={isWanted} />
      <div className="modal__buttons">
        <button type="button" className="button" onClick={onClose}>
          {t().words.cancel}
        </button>
        <button
          type="button"
          className="button button--main"
          disabled={isWanted || !isResting(stage)}
          onClick={onAgain}
        >
          {t().servers.again}
        </button>
      </div>
    </Modal>
  );
}
