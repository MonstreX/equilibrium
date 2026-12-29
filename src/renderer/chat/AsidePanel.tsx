import { t } from "@shared/texts";
import { useLayoutEffect, useMemo, useRef } from "react";
import { IconButton } from "../components/IconButton";
import { useEscape } from "./InfoPanel";
import { LinkedFiles } from "./links";
import { CopyButton, Markdown } from "./Markdown";
import type { Exchange } from "./store";

function Answer({ exchange: { answer, unfinished, problem } }: { exchange: Exchange }) {
  if (problem !== undefined) return <p className="remark remark--error">{t().aside.failed(problem)}</p>;
  if (answer === undefined)
    return (
      <p className="info__note" role="status">
        {t().aside.answering}
      </p>
    );
  return (
    <article className="answer">
      <Markdown text={answer} />
      {unfinished && <p className="info__note">{t().aside.unfinished}</p>}
      <span className="answer__side">
        <CopyButton text={answer} />
      </span>
    </article>
  );
}

interface Props {
  projectId: string;
  talk: Exchange[];
  /** The search in the conversation is open. */
  searching: boolean;
  onClose(): void;
}

/** Questions of `/btw` with their answers, over the text field until Esc. The conversation does not get them. */
export function AsidePanel({ projectId, talk, searching, onClose }: Props) {
  useEscape(searching, onClose);
  const base = useMemo(() => ({ projectId, folder: "" }), [projectId]);
  const page = useRef<HTMLDivElement>(null);
  const newest = useRef<HTMLLIElement>(null);
  const last = talk.at(-1);
  useLayoutEffect(() => {
    // A long answer is read from its question on.
    if (last && page.current && newest.current)
      page.current.scrollTop = newest.current.offsetTop - page.current.offsetTop;
  }, [last]);
  return (
    <section className="info" aria-label={t().aside.title}>
      <header className="info__header">
        <h3 className="info__title">{t().aside.title}</h3>
        <span className="info__reading">{t().aside.note}</span>
        <IconButton icon="close" label={t().info.close} onClick={onClose} />
      </header>
      <div className="info__page" ref={page}>
        <LinkedFiles value={base}>
          <ul className="aside">
            {talk.map((exchange) => (
              <li key={exchange.id} ref={exchange === last ? newest : undefined} className="aside__exchange">
                <p className="aside__question">{exchange.question}</p>
                <Answer exchange={exchange} />
              </li>
            ))}
          </ul>
        </LinkedFiles>
      </div>
      <p className="aside__how">{talk.length === 0 ? t().aside.how : t().aside.more}</p>
    </section>
  );
}
