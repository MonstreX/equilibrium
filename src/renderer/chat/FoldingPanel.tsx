import type { ReactNode } from "react";
import { Chevron } from "../components/Chevron";

interface Props {
  name: string;
  count: string;
  /** What stands in the line while the rest is folded. */
  now?: string;
  folded: boolean;
  onFold(folded: boolean): void;
  /** Buttons at the end of the line. */
  buttons?: ReactNode;
  children: ReactNode;
}

/** A panel over the message field that folds into one line. */
export function FoldingPanel({ name, count, now, folded, onFold, buttons, children }: Props) {
  return (
    <section className="tasks" aria-label={name}>
      <div className="tasks__header">
        <button type="button" className="tasks__line" aria-expanded={!folded} onClick={() => onFold(!folded)}>
          <Chevron />
          <span>{name}</span>
          <span className="tasks__count">{count}</span>
          {folded && now && <span className="tasks__now">{now}</span>}
        </button>
        {buttons}
      </div>
      {!folded && children}
    </section>
  );
}
