import type { MachineQuestion } from "@shared/machines";
import { t } from "@shared/texts";
import { type FormEvent, useState } from "react";
import { useMachines } from "../machines";
import { send, useSettings } from "../state";
import { Modal } from "./Dialogs";

function Question({ question: { id, machineId, text, kind } }: { question: MachineQuestion }) {
  const name = useSettings().machines.find((machine) => machine.id === machineId)?.name ?? "";
  const [secret, setSecret] = useState("");
  const words = t().servers;
  const answer = (event: FormEvent) => {
    event.preventDefault();
    if (kind === "notice") return;
    send("answerMachine", id, kind === "confirm" ? "yes" : secret);
  };
  return (
    <Modal title={words.asks(name)} onClose={() => send("answerMachine", id, null)}>
      <form className="form" noValidate onSubmit={answer}>
        <p className="machine-question">{text}</p>
        {kind === "secret" && (
          <>
            <input
              className="field"
              type="password"
              aria-label={words.answer}
              autoComplete="off"
              data-first-focus
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
            />
            <p className="remark">{words.notStored}</p>
          </>
        )}
        {kind !== "notice" && (
          <div className="form__line">
            <button type="submit" className="button button--main">
              {kind === "confirm" ? words.trust : words.connect}
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}

/** What `ssh` wants to know, one after the other. */
export function MachineQuestions() {
  const question = useMachines((view) => view.questions[0]);
  return question ? <Question key={question.id} question={question} /> : null;
}
