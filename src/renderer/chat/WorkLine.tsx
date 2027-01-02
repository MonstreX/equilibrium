import { t } from "@shared/texts";
import { useContext, useLayoutEffect, useMemo, useState } from "react";
import { Chevron } from "../components/Chevron";
import { useSeconds } from "../components/seconds";
import { useSettings } from "../state";
import { clockTime, wholeWhen } from "../when";
import type { Busy } from "./busy";
import type { Shown } from "./groups";
import { KeepEnd } from "./seen";
import { type Worked, workedIn } from "./worked";

/** `1m 03s`, in the language of the user. */
function lasted(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return t().chat.lasted(Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60);
}

/** At the end of the conversation while the agent works: a light runs through the word, and the time goes on. */
export function WorkLine({ busy, since }: { busy: "starting" | "working"; since?: number }) {
  const now = useSeconds(true);
  const works = busy === "working";
  const keepEnd = useContext(KeepEnd);
  // It has made the conversation longer.
  useLayoutEffect(keepEnd, [keepEnd]);
  return (
    <p className="work-line">
      <span className="work-line__word" role="status">
        {works ? t().chat.works : t().chat.starting}
      </span>
      {works && (
        // The conversation is read aloud as it grows, and nobody wants to hear every second.
        <span className="work-line__time" aria-live="off">
          {since !== undefined && `${lasted(now - since)} · `}
          {t().chat.escStops}
        </span>
      )}
    </p>
  );
}

interface WorkedLineProps {
  worked: Worked;
  isFolded: boolean;
  onFold(): void;
}

/** What stays of it below the answer. A click folds the actions of the answer away, never what the agent has said. */
function WorkedLine({ worked: { tookMs, ended, runs }, isFolded, onFold }: WorkedLineProps) {
  const text = t().chat.worked(lasted(Math.max(tookMs, 1000)), clockTime(ended));
  if (runs.length === 0)
    return (
      <p className="work-line" title={wholeWhen(ended)}>
        {text}
      </p>
    );
  const hint = `${isFolded ? t().chat.showActions : t().chat.hideActions}\n${wholeWhen(ended)}`;
  return (
    <button
      type="button"
      className="work-line work-line--folds"
      aria-expanded={!isFolded}
      title={hint}
      onClick={onFold}
    >
      <Chevron />
      {text}
    </button>
  );
}

/** The lines with the times of the work, if the user wants them instead of the sign. */
export function useWorkLines(shown: Shown[], works: boolean, busy: Busy) {
  const isWanted = useSettings().chatWork === "line";
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const { all, since } = useMemo(() => (isWanted ? workedIn(shown, works) : { all: [] }), [isWanted, shown, works]);
  const ends = useMemo(() => new Map(all.map((worked) => [worked.last, worked])), [all]);
  const hidden = useMemo(
    () => new Set(all.filter(({ id }) => folded.has(id)).flatMap(({ runs }) => runs)),
    [all, folded],
  );
  const fold = (id: string) =>
    setFolded((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return {
    isWanted,
    /** Folded away by the user. */
    isHidden: (id: string) => hidden.has(id),
    /** Stands below the last part of an answer. */
    below: (id: string) => {
      const worked = ends.get(id);
      if (!worked) return null;
      const { id: turn } = worked;
      return (
        <WorkedLine key={`worked ${turn}`} worked={worked} isFolded={folded.has(turn)} onFold={() => fold(turn)} />
      );
    },
    now: isWanted && busy ? <WorkLine busy={busy} since={since} /> : null,
  };
}
