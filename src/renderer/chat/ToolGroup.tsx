import { t } from "@shared/texts";
import type { ChatItem } from "@shared/types";
import { type ReactNode, useCallback, useState } from "react";
import { Chevron } from "../components/Chevron";
import { useSettings } from "../state";
import { describeRun, type Run } from "./groups";

interface Props {
  run: Run;
  /** `opened`: the user has opened the item. */
  show(item: ChatItem, opened: () => void): ReactNode;
}

/** Actions that follow each other: one by one while the agent works on them, afterwards in one line. */
export function ToolGroup({ run, show }: Props) {
  const [open, setOpen] = useState(false);
  // Always the same function: otherwise every new piece of the answer would draw all the actions again.
  const opened = useCallback(() => setOpen(true), []);
  const { text, failed } = describeRun(run);
  const folds = useSettings().foldActions && run.folds;
  return (
    <div className={`tool-group${folds ? " tool-group--over" : ""}`}>
      {folds && (
        <button type="button" className="tool-group__line" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Chevron />
          <span>{text}</span>
          {failed > 0 && <span className="tool-group__failed">{t().tools.failed(failed)}</span>}
        </button>
      )}
      {/* The place in the tree stays the same, so an action the user reads is still open afterwards. */}
      {(open || !folds) && <div className="tool-group__items">{run.items.map((item) => show(item, opened))}</div>}
    </div>
  );
}
