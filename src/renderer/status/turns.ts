import { restingTabs } from "@shared/inactive";
import type { TabState } from "@shared/types";
import { create } from "zustand";
import { bridge, useView } from "../state";

/** The last piece of work in a tab: an answer of an agent or a command. */
export interface Turn {
  /** Unix milliseconds. */
  began: number;
  /** Set when it is over. */
  tookMs?: number;
}

/** An agent that asks something is still at the same work. */
export const isBusy = (state: TabState | undefined): boolean => state === "working" || state === "attention";

/** Nothing is known about work that had begun before the window was there. */
export function turnAfter(
  turn: Turn | undefined,
  before: TabState | undefined,
  state: TabState,
  now: number,
): Turn | undefined {
  if (isBusy(state)) return isBusy(before) ? turn : { began: now };
  return turn && turn.tookMs === undefined ? { ...turn, tookMs: now - turn.began } : turn;
}

/** By tab. */
export const useTurns = create<Record<string, Turn | undefined>>(() => ({}));

/**
 * Follows only what the core tells as a change: the first states of a new window say nothing about their beginning.
 * Has to be connected before the state of the window, which then still has the state before the change.
 */
export function connectTurns(): void {
  bridge.on("tabState", ({ tabId, state }) => {
    const before = useView.getState().tabStates[tabId];
    useTurns.setState((turns) => ({ [tabId]: turnAfter(turns[tabId], before, state, Date.now()) }));
  });
  // Nobody tells of the end of a turn that was cut off with its project.
  bridge.on("state", (app) => {
    const resting = restingTabs(app);
    const known = Object.entries(useTurns.getState());
    const left = known.filter(([tabId]) => !resting.has(tabId));
    if (left.length < known.length) useTurns.setState(Object.fromEntries(left), true);
  });
}

/** `1:05`, or with hours `1:02:05`. */
export function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}
