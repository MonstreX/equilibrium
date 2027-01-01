import { t } from "@shared/texts";
import type { ChatInfo, ChatItem } from "@shared/types";
import { Snake } from "../components/Snake";
import { isRun, type Shown } from "./groups";

/** What the agent does with a message; nothing while it rests or waits for the user. */
export type Busy = "starting" | "working" | null;

const isWaiting = (item: ChatItem) => item.type === "user" && item.queued === true;

/** An agent that starts only because the tab was opened has no message to work on. */
export function busyOf(status: ChatInfo["status"], items: ChatItem[]): Busy {
  if (status === "working") return "working";
  return status === "starting" && items.some(isWaiting) ? "starting" : null;
}

/** Words of the app stand between the answers, but nobody works on them. */
const REMARKS: string[] = ["notice", "account", "agent", "limit"];
const isAnswer = (one: Shown) => isRun(one) || (one.type !== "user" && !REMARKS.includes(one.type));

/**
 * Where the sign of work stands: beside the message until the agent begins to answer it, then beside the last thing the
 * agent does or says. While it only starts, that is the first message of the queue.
 */
export function workedOn(busy: Busy, shown: Shown[]): string | undefined {
  if (!busy) return undefined;
  if (busy === "working") {
    const taken = shown.findLastIndex((one) => !isRun(one) && one.type === "user" && !one.queued);
    const current = shown.slice(taken + 1).findLast(isAnswer) ?? shown[taken];
    if (current) return current.id;
  }
  return shown.find((one) => !isRun(one) && isWaiting(one))?.id;
}

/** Moves while there is no end of the answer yet. */
export function Working({ busy }: { busy: "starting" | "working" }) {
  const label = t().chat[busy];
  return (
    <span className="working" role="status" title={label}>
      <Snake />
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/** The sign at the last line of what stands before it. It takes no height. */
export function WorkingHere() {
  return (
    <div className="working-here">
      <Working busy="working" />
    </div>
  );
}
