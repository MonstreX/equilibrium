import { type AlertKind, alertKind, GATHER_MS, type SoundChoice, soundFor } from "@shared/alerts";
import type { Events } from "@shared/api";
import { restingTabs } from "@shared/inactive";
import { t } from "@shared/texts";
import type { AppState, Tab } from "@shared/types";

export interface Alert {
  tab: Tab;
  title: string;
  text: string;
  /** The app makes the sound itself, or the user wants none. */
  silent: boolean;
}

/**
 * What Windows should tell the user about the new state of a tab, if anything. The core says whether an agent has acted
 * there: it goes on when this process fails, and after its own failure no agent has done anything yet.
 */
export function alertOf(app: AppState, { tabId, ...change }: Events["tabState"]): Alert | undefined {
  const tab = app.tabs.find(({ id }) => id === tabId);
  const kind = alertKind(change);
  const { notifyAttention, notifyDone } = app.settings;
  if (!tab || !kind || !(kind === "asks" ? notifyAttention : notifyDone)) return undefined;
  const project = app.projects.find(({ id }) => id === tab.projectId);
  const title = [tab.title, project?.name].filter(Boolean).join(" · ");
  const texts = { asks: t().app.agentWaits, failed: t().app.agentFailed, done: t().app.agentDone };
  return { tab, title, text: texts[kind], silent: app.settings[soundFor(kind)] !== "windows" };
}

const MOMENT_MS = 1000;

/**
 * What comes within a moment makes one sound, whether that is one of the app or of Windows. The app's own are made by the
 * window: from the first event on it gathers for `GATHER_MS`, and then one sound tells of all, see `connectSounds`.
 */
export class OneSound {
  /** The last sound that was heard. */
  private last = Number.NEGATIVE_INFINITY;
  /** Then the window tells of what it has gathered. This time stays also if nothing is left of it. */
  private rings = Number.NEGATIVE_INFINITY;
  private readonly gathered = new Map<string, { kind: AlertKind; isOwn: boolean }>();

  /** Whether the event has to be silent as another one has just sounded or will. `choice`: its own sound. */
  isTaken(tabId: string, kind: AlertKind, choice: SoundChoice | undefined, now: number): boolean {
    this.settle(now);
    if (now >= this.rings) this.rings = now + GATHER_MS;
    const isOwn = choice !== undefined && choice !== "none" && choice !== "windows";
    const before = this.willRing();
    this.gathered.set(tabId, { kind, isOwn });
    if (now - this.last < MOMENT_MS || (isOwn ? before : this.willRing())) return true;
    if (choice === "windows") this.last = now;
    return false;
  }

  /** The agent of the tab goes on at once: the window does not tell of it either. */
  drops(tabId: string, now: number): void {
    this.settle(now);
    this.gathered.delete(tabId);
  }

  /** Nor does it tell of tabs that were closed or whose project was put aside. */
  follow(state: Pick<AppState, "tabs" | "projects">, now: number): void {
    const resting = restingTabs(state);
    const isThere = (tabId: string) => !resting.has(tabId) && state.tabs.some(({ id }) => id === tabId);
    for (const tabId of [...this.gathered.keys()]) if (!isThere(tabId)) this.drops(tabId, now);
  }

  /** A question or a failure decides about the sound, also if that is none of the app's own. */
  private willRing(): boolean {
    const all = [...this.gathered.values()];
    return (all.find(({ kind }) => kind !== "done") ?? all[0])?.isOwn === true;
  }

  private settle(now: number): void {
    if (now < this.rings) return;
    if (this.willRing()) this.last = this.rings;
    this.gathered.clear();
  }
}
