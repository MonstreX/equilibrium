import type { ChatItem } from "@shared/types";
import { isAnswer } from "./busy";
import { isRun, type Shown } from "./groups";

/** From a message of the user to the last thing the agent has done or said for it. */
export interface Worked {
  /** Of the message. */
  id: string;
  /** The part of the conversation it ends with. */
  last: string;
  tookMs: number;
  /** Unix milliseconds. */
  ended: number;
  /** Its actions, which can be folded away. */
  runs: string[];
}

interface Turn {
  id: string;
  began: number | undefined;
  ended: number;
  last?: Shown;
  runs: string[];
  /** The agent is known to have ended, been stopped or failed. */
  isOver: boolean;
}

/** A message that comes so long after an action was not sent into the work: the agent had been cut off. */
const CUT_OFF_MS = 30 * 60_000;

const endOf = (one: Shown): number =>
  Math.max(0, ...(isRun(one) ? one.items : [one]).map(({ at = 0, until = 0 }) => Math.max(at, until)));

/** An agent ends with words. A message after an action alone has been taken on the way, and the work goes on. */
const isJoined = ({ last, ended, isOver }: Turn, at = 0): boolean =>
  last !== undefined && (isRun(last) || last.type === "tool") && !isOver && at - ended < CUT_OFF_MS;

function goOn(turn: Turn, one: Shown): void {
  turn.last = one;
  turn.ended = Math.max(turn.ended, endOf(one));
  turn.isOver = (isRun(one) ? one.items : [one]).some(({ until }) => until !== undefined);
  if (isRun(one)) turn.runs.push(one.id);
}

const closed = ({ id, began, ended, last, runs }: Turn): Worked[] =>
  last && began !== undefined && ended >= began ? [{ id, last: last.id, tookMs: ended - began, ended, runs }] : [];

const begins = ({ id, at }: ChatItem): Turn => ({ id, began: at, ended: 0, runs: [], isOver: false });

/** What a part of the conversation means for the time of the work. A message that waits means nothing yet. */
function meaningOf(one: Shown, turn: Turn | undefined): "work" | "end" | "begin" | "none" {
  if (isRun(one) || isAnswer(one)) return "work";
  if (one.type === "notice" || one.type === "limit") return "end";
  if (one.type !== "user") return "begin";
  return one.queued || (turn && isJoined(turn, one.at)) ? "none" : "begin";
}

/** How long the agent has worked for each message, and since when it `works` now. Nothing is told where nobody knows the times. */
export function workedIn(shown: Shown[], works: boolean): { all: Worked[]; since?: number } {
  const all: Turn[] = [];
  for (const one of shown) {
    const turn = all.at(-1);
    const meaning = meaningOf(one, turn);
    if (meaning === "begin") all.push(begins(one as ChatItem));
    if (!turn) continue;
    if (meaning === "end") turn.isOver = true;
    if (meaning === "work") goOn(turn, one);
  }
  const now = works ? all.pop() : undefined;
  return { all: all.flatMap(closed), since: now?.began };
}
