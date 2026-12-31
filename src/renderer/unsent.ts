import { serverOf } from "@shared/env";
import type { AppState, Tab } from "@shared/types";
import { isOnServer } from "./machines";
import { showError, useView } from "./state";

export interface Typed {
  /** Gives the text to the core that has the tab. */
  send(tabId: string): Promise<unknown>;
  /** The same text for this computer, for as long as that core is out of reach. */
  text(tabId: string): string;
  /** The text of an earlier window, which has never come to its core. */
  putBack(tabId: string, text: string): void;
}

/**
 * What the user types into the tabs of one kind and the app keeps for the next start: it goes to the app a moment after a
 * change. As long as the server of a tab is out of reach it stays on this computer, and goes when the connection is back,
 * also if the app was closed meanwhile.
 */
export class Unsent {
  private readonly waiting = new Map<string, number>();
  /** The project of every tab that is open. */
  private readonly places = new Map<string, string>();
  /** Tabs whose server is not connected. They may be missing in the state, but nobody has closed them. */
  private readonly parted = new Set<string>();
  /** Tabs whose text has not arrived where it is kept. */
  private readonly unsent = new Set<string>();
  /** Tabs of servers for which it is known whether an earlier window has left something. */
  private readonly searched = new Set<string>();

  constructor(
    private readonly kind: Tab["kind"],
    /** So long after a change it goes, also if the user goes on typing. */
    private readonly ms: number,
    private readonly typed: Typed,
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
      this.keep(tabId);
      return;
    }
    this.typed.send(tabId).then(
      () => {
        if (this.searched.has(tabId)) window.localStorage.removeItem(this.place(tabId));
      },
      (error) => {
        // The connection may break for good before the window is told of it.
        if (this.parted.has(tabId) || isOnServer(tabId)) this.keep(tabId);
        else this.unsent.add(tabId);
        showError(error);
      },
    );
  }

  private keep(tabId: string): void {
    this.unsent.add(tabId);
    this.searched.add(tabId);
    window.localStorage.setItem(this.place(tabId), this.typed.text(tabId));
  }

  private place(tabId: string): string {
    return `unsent:${this.kind}:${tabId}`;
  }

  /** What an earlier window has left for the tabs of the servers that are connected now. */
  private search(app: AppState): void {
    const there = new Set(app.projects.filter(({ env }) => serverOf(env) !== null).map(({ id }) => id));
    for (const { id, kind, projectId } of app.tabs) {
      if (kind !== this.kind || !there.has(projectId) || this.parted.has(id) || this.searched.has(id)) continue;
      this.searched.add(id);
      const text = window.localStorage.getItem(this.place(id));
      if (text !== null) this.typed.putBack(id, text);
    }
  }

  /** Does not wait for the timers: the window is about to go. */
  all(): void {
    for (const tabId of [...this.waiting.keys()]) this.now(tabId);
  }

  /** Returns the tabs that are open, also those that are only out of reach. What is typed into others is not needed. */
  follow(app: AppState): Set<string> {
    const open = new Set(app.tabs.map(({ id }) => id));
    for (const tab of app.tabs) if (tab.kind === this.kind) this.places.set(tab.id, tab.projectId);
    const before = [...this.parted];
    this.parted.clear();
    for (const tabId of this.partedNow(app, open)) {
      this.parted.add(tabId);
      open.add(tabId);
    }
    const back = before.filter((tabId) => open.has(tabId) && !this.parted.has(tabId));
    for (const tabId of this.unsent) if (!open.has(tabId)) this.unsent.delete(tabId);
    for (const tabId of [...this.waiting.keys()]) if (!open.has(tabId)) this.stop(tabId);
    for (const tabId of back) if (this.unsent.delete(tabId)) this.now(tabId);
    this.search(app);
    return open;
  }

  /** Also tabs that are not in the state any more: they come back with the connection to their server. */
  private partedNow({ projects, away = [], parted = [] }: AppState, open: ReadonlySet<string>): string[] {
    const servers = new Set([...away, ...parted]);
    const gone = new Set(projects.filter(({ env }) => servers.has(serverOf(env) ?? "")).map(({ id }) => id));
    for (const [tabId, projectId] of this.places) {
      if (!open.has(tabId) && !gone.has(projectId)) this.places.delete(tabId);
    }
    return [...this.places].flatMap(([tabId, projectId]) => (gone.has(projectId) ? [tabId] : []));
  }

  private stop(tabId: string): void {
    window.clearTimeout(this.waiting.get(tabId));
    this.waiting.delete(tabId);
  }
}
