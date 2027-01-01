import { shownBy } from "@shared/pictures";
import { t } from "@shared/texts";
import type { ChatItem } from "@shared/types";
import { type ToolItem, toolKind } from "./tools";

/**
 * Actions that follow each other, with the thoughts between them. Already the first one makes a run: it keeps its place on
 * the page when others follow, and stays open if the user has opened it.
 */
export interface Run {
  /** The number of its first item: it stays while the run grows. */
  id: string;
  items: ChatItem[];
  tools: ToolItem[];
  /** The agent has gone on to something else, and there is more than one action, so they fold into a line. */
  folds: boolean;
}

export type Shown = ChatItem | Run;

export const isRun = (shown: Shown): shown is Run => "tools" in shown;

/** The user has to see a plan, what an agent shows them, and what waits for an answer or was refused. */
function isQuiet(item: ChatItem): boolean {
  if (item.type === "tool") return item.name !== "ExitPlanMode" && !shownBy(item);
  if (item.type === "permission") return item.answer === "allowed" || item.answer === "always";
  return item.type === "thinking";
}

function runOf(items: ChatItem[], isLast: boolean, works: boolean): Shown[] {
  if (items.length === 0) return [];
  const tools = items.filter((item) => item.type === "tool");
  const busy = works && (isLast || tools.some(({ status }) => status === "running"));
  return [{ id: items[0].id, items, tools, folds: tools.length > 1 && !busy }];
}

/** Whether the agent has gone on to something else with this item. A message that still waits says nothing about that. */
function goesOn(item: ChatItem): boolean {
  if (item.type === "user") return !item.queued;
  return !isQuiet(item) && item.type !== "permission" && item.type !== "notice";
}

/** Puts actions that follow each other together. `works`: the agent has not ended its turn. */
export function groupRuns(items: ChatItem[], works: boolean): Shown[] {
  const shown: Shown[] = [];
  const lastWord = items.findLastIndex(goesOn);
  let run: ChatItem[] = [];
  for (const [index, item] of items.entries()) {
    if (isQuiet(item)) {
      run.push(item);
      continue;
    }
    shown.push(...runOf(run, index > lastWord, works), item);
    run = [];
  }
  return [...shown, ...runOf(run, true, works)];
}

const OTHER = "other";

/** What a folded run says about itself: `12 actions: 9 commands, 2 edits, 1 read`. */
export function describeRun({ tools }: Run): { text: string; failed: number } {
  const { counted, actions } = t().tools;
  const counts = new Map<keyof typeof counted, number>();
  for (const { name } of tools) {
    const kind = toolKind(name);
    // A plan is no action of its own kind.
    const group = kind && kind !== "plan" ? kind : OTHER;
    counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const sorted = [...counts].sort(([one, a], [other, b]) => Number(one === OTHER) - Number(other === OTHER) || b - a);
  return {
    text: `${actions(tools.length)}: ${sorted.map(([kind, count]) => counted[kind](count)).join(", ")}`,
    failed: tools.filter(({ status }) => status === "error").length,
  };
}

/** Whether a limit has stopped the agent, and the conversation has moved to another account or agent since, without a word from the user. */
export function isStoppedByLimit(items: ChatItem[]): boolean {
  const last = items.findLastIndex(({ type }) => type !== "account" && type !== "agent" && type !== "notice");
  const since = items.slice(last + 1);
  return items[last]?.type === "limit" && since.some(({ type }) => type !== "notice");
}
