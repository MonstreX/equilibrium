import type { Machine } from "@shared/machines";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type FormEvent, useRef, useState } from "react";
import { connectServer, dropServer, envOfServer, isResting, keepServer, usePlace } from "../machines";
import { send, showError } from "../state";
import { Modal } from "./Dialogs";
import { type Draft, EMPTY_DRAFT, ServerFields, serverFrom } from "./ServerForm";

/** What the app is doing with a server, or why it could not connect. */
export function ServerStage({ id }: { id: string }) {
  const { stage, problem } = usePlace(id);
  return (
    <div role="status" className="server-stage">
      <p>{t().servers.stages[stage]}</p>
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
  return (
    <Modal title={t().servers.title} onClose={close}>
      <form className="form" noValidate onSubmit={submit}>
        <fieldset className="form form__plain" disabled={isBusy}>
          <ServerFields draft={draft} onChange={setDraft} />
        </fieldset>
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
  onAgain(): void;
  onClose(): void;
}

/** Until a server that is in the list already is connected. */
export function WaitForServer({ id, onAgain, onClose }: WaitProps) {
  const { name, stage } = usePlace(id);
  return (
    <Modal title={t().servers.asks(name)} onClose={onClose}>
      <ServerStage id={id} />
      <div className="modal__buttons">
        <button type="button" className="button" onClick={onClose}>
          {t().words.cancel}
        </button>
        <button type="button" className="button button--main" disabled={!isResting(stage)} onClick={onAgain}>
          {t().servers.again}
        </button>
      </div>
    </Modal>
  );
}
