import { serverOf } from "@shared/env";
import type { AppState, Tab } from "@shared/types";
import { showError, useView } from "./state";

/**
 * What the user types into the tabs of one kind and the app keeps for the next start: it goes to the app a moment after a
 * change. As long as the server of a tab is out of reach it stays here, and goes when the connection is back.
 */
export class Unsent {
  private readonly waiting = new Map<string, number>();
  /** The project of every tab that is open. */
  private readonly places = new Map<string, string>();
  /** Tabs whose server is not connected: they are missing in the state, but nobody has closed them. */
  private readonly parted = new Set<string>();
  /** Tabs whose text has not arrived where it is kept. */
  private readonly unsent = new Set<string>();

  constructor(
    private readonly kind: Tab["kind"],
    /** So long after a change it goes, also if the user goes on typing. */
    private readonly ms: number,
    private readonly send: (tabId: string) => Promise<unknown>,
  ) {}

  /** The first state of a page comes without an event, so the place is also noted with the first change. */
  note(tabId: string): void {
    const tab = useView.getState().app?.tabs.find(({ id }) => id === tabId);
    if (tab) this.places.set(tabId, tab.projectId);
  }

  soon(tabId: string): void {
    if (this.waiting.has(tabId)) return;
    this.waiting.set(
      tabId,
      window.setTimeout(() => this.now(tabId), this.ms),
    );
  }

  now(tabId: string): void {
    this.stop(tabId);
    if (this.parted.has(tabId)) {
      this.unsent.add(tabId);
      return;
    }
    this.send(tabId).catch((error) => {
      this.unsent.add(tabId);
      showError(error);
    });
  }

  /** Does not wait for the timers: the window is about to go. */
  all(): void {
    for (const tabId of [...this.waiting.keys()]) this.now(tabId);
  }

  /** Returns the tabs that are open, also those that are only out of reach. What is typed into others is not needed. */
  follow(app: AppState): Set<string> {
    const open = new Set(app.tabs.map(({ id }) => id));
    for (const tab of app.tabs) if (tab.kind === this.kind) this.places.set(tab.id, tab.projectId);
    const back = [...this.parted].filter((tabId) => open.has(tabId));
    this.parted.clear();
    for (const tabId of this.partedNow(app, open)) {
      this.parted.add(tabId);
      open.add(tabId);
    }
    for (const tabId of this.unsent) if (!open.has(tabId)) this.unsent.delete(tabId);
    for (const tabId of [...this.waiting.keys()]) if (!open.has(tabId)) this.stop(tabId);
    for (const tabId of back) if (this.unsent.delete(tabId)) this.now(tabId);
    return open;
  }

  /** Tabs that are not in the state any more, but come back with the connection to their server. */
  private partedNow({ projects, away = [] }: AppState, open: ReadonlySet<string>): string[] {
    const gone = new Set(projects.filter(({ env }) => away.includes(serverOf(env) ?? "")).map(({ id }) => id));
    for (const [tabId, projectId] of this.places) {
      if (!open.has(tabId) && !gone.has(projectId)) this.places.delete(tabId);
    }
    return [...this.places.keys()].filter((tabId) => !open.has(tabId));
  }

  private stop(tabId: string): void {
    window.clearTimeout(this.waiting.get(tabId));
    this.waiting.delete(tabId);
  }
}
