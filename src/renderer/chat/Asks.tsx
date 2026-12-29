import { t } from "@shared/texts";
import type { ChatItem, ChatQuestion, PermissionAnswer } from "@shared/types";
import { type FormEvent, useState } from "react";
import { send } from "../state";
import { ToolInput } from "./ToolCard";
import { describeTool } from "./tools";

type PermissionItem = Extract<ChatItem, { type: "permission" }>;
type QuestionItem = Extract<ChatItem, { type: "question" }>;

interface PermissionProps {
  tabId: string;
  item: PermissionItem;
  projectPath: string;
}

/** What the agent wants to do. Without an answer it does not happen. */
export function PermissionCard({ tabId, item, projectPath }: PermissionProps) {
  const [comment, setComment] = useState("");
  const { title, detail } = describeTool(item.tool, item.input, projectPath);
  const answer = (value: PermissionAnswer) => send("chatAnswer", tabId, item.id, value);
  if (item.answer) {
    return (
      <p className={`ask-result ask-result--${item.answer}`}>
        {t().asks.results[item.answer]}: {title} {detail.split("\n")[0]}
      </p>
    );
  }
  return (
    <section className="ask" aria-label={t().asks.permission(title)}>
      <h3 className="ask__title">
        {title} <span className="ask__detail">{detail.split("\n")[0]}</span>
      </h3>
      {item.reason && <p className="ask__reason">{item.reason}</p>}
      <ToolInput name={item.tool} input={item.input} />
      <div className="ask__buttons">
        {!item.onlyAlways && (
          <button type="button" className="button button--main" onClick={() => answer({ kind: "allow" })}>
            {t().asks.allow}
          </button>
        )}
        {item.always && (
          <button
            type="button"
            className="button"
            title={t().asks.dontAsk(item.always)}
            onClick={() => answer({ kind: "always" })}
          >
            {t().asks.always}
          </button>
        )}
        <input
          className="field ask__comment"
          placeholder={t().asks.why}
          aria-label={t().asks.comment}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && comment.trim()) answer({ kind: "deny", message: comment });
          }}
        />
        <button type="button" className="button" onClick={() => answer({ kind: "deny", message: comment })}>
          {t().asks.deny}
        </button>
      </div>
      {item.always && <p className="ask__reason">{t().asks.alwaysMeans(item.always)}</p>}
    </section>
  );
}

const OTHER = "\u0000other";

interface ChoiceProps {
  question: ChatQuestion;
  chosen: string[];
  other: string;
  onChoose(chosen: string[]): void;
  onOther(text: string): void;
}

function Choice({ question, chosen, other, onChoose, onOther }: ChoiceProps) {
  const { multiSelect } = question;
  const toggle = (label: string) => {
    if (!multiSelect) onChoose([label]);
    else onChoose(chosen.includes(label) ? chosen.filter((item) => item !== label) : [...chosen, label]);
  };
  const options = [...question.options, { label: OTHER, description: "" }];
  return (
    <fieldset className="ask__question">
      <legend>{question.question}</legend>
      {options.map(({ label, description }) => (
        <label key={label} className="ask__option">
          <input
            type={multiSelect ? "checkbox" : "radio"}
            name={question.question}
            checked={chosen.includes(label)}
            onChange={() => toggle(label)}
          />
          {label === OTHER ? (
            <input
              className="field ask__comment"
              type={question.secret ? "password" : "text"}
              autoComplete="off"
              placeholder={t().asks.other}
              aria-label={t().asks.otherAnswer}
              value={other}
              onChange={(event) => {
                onOther(event.target.value);
                if (!chosen.includes(OTHER)) toggle(OTHER);
              }}
            />
          ) : (
            <span>
              {label}
              <span className="ask__description">{description}</span>
            </span>
          )}
        </label>
      ))}
    </fieldset>
  );
}

function answerText(chosen: string[], other: string): string {
  return chosen
    .map((label) => (label === OTHER ? other.trim() : label))
    .filter(Boolean)
    .join(", ");
}

interface AnswersProps {
  questions: ChatQuestion[];
  answers: Record<string, string>;
}

/** What the user has answered. */
export function Answers({ questions, answers }: AnswersProps) {
  return (
    <dl className="ask-result">
      {questions.map(({ question }) => (
        <div key={question}>
          <dt>{question}</dt>
          <dd>{answers[question] || t().asks.noAnswer}</dd>
        </div>
      ))}
    </dl>
  );
}

export function QuestionCard({ tabId, item }: { tabId: string; item: QuestionItem }) {
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const answers = Object.fromEntries(
    item.questions.map(({ question }) => [question, answerText(chosen[question] ?? [], other[question] ?? "")]),
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send("chatAnswer", tabId, item.id, { kind: "answers", answers });
  };
  return (
    <form noValidate className="ask" aria-label={t().asks.question} onSubmit={submit}>
      {item.questions.map((question) => (
        <Choice
          key={question.question}
          question={question}
          chosen={chosen[question.question] ?? []}
          other={other[question.question] ?? ""}
          onChoose={(labels) => setChosen({ ...chosen, [question.question]: labels })}
          onOther={(text) => setOther({ ...other, [question.question]: text })}
        />
      ))}
      <div className="ask__buttons">
        <button type="submit" className="button button--main" disabled={!Object.values(answers).every(Boolean)}>
          {t().asks.answer}
        </button>
        <button type="button" className="button" onClick={() => send("chatAnswer", tabId, item.id, { kind: "deny" })}>
          {t().asks.skip}
        </button>
      </div>
    </form>
  );
}
