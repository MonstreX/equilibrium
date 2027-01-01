import type { Events } from "@shared/api";
import { restingTabs } from "@shared/inactive";
import type { Server } from "../link/server";
import type { Store } from "../store";
import { restCommands } from "./commands";
import type { CoreHandlers } from "./dispatch";
import { keepWish } from "./machine-projects";
import { neighbourOf } from "./tabs";

type Send = Server["emit"];

/** Everything but the states of tabs whose project is put aside: what ends there is no news. */
export function withoutResting(store: Store, send: Send): Send {
  return (event, payload) => {
    if (event === "tabState" && restingTabs(store.state).has((payload as Events["tabState"]).tabId)) return;
    send(event, payload);
  };
}

interface Programs {
  /** Takes the browser from the agent of a tab, and ends a chat. The tab stays, as with `stop`. */
  rest(tabId: string): Promise<void>;
  /** Learns which agents in terminals the user has already ended. */
  lastLook(tabIds: string[]): Promise<void>;
  /** Ends what runs in a terminal. */
  stop(tabId: string): Promise<void>;
}

/** Projects the user has put aside: nothing runs in them, and their tabs wait for the return. */
export class InactiveProjects {
  /** Projects whose programs are still being ended. */
  private readonly ending = new Map<string, Promise<unknown>>();

  constructor(
    private readonly store: Store,
    private readonly programs: Programs,
  ) {}

  async putAside(id: string): Promise<void> {
    const { store } = this;
    const project = store.project(id);
    if (project.inactive) return;
    // The project is marked first: nothing new can be started in it while its programs are ending.
    store.update((state) => {
      project.inactive = true;
      if (state.activeProjectId === id) state.activeProjectId = neighbourOf(state.projects, id);
    });
    const own = store.state.tabs.filter(({ projectId }) => projectId === id).map((tab) => tab.id);
    const ended = this.end(own);
    this.ending.set(id, ended);
    await ended.finally(() => this.ending.delete(id));
  }

  /** Waits for all of them also if one cannot be ended. */
  private async end(tabIds: string[]): Promise<void> {
    const { programs } = this;
    const rests = tabIds.map((tabId) => programs.rest(tabId));
    const looked = programs.lastLook(tabIds);
    const stops = tabIds.map((tabId) => looked.then(() => programs.stop(tabId)));
    const ends = await Promise.allSettled([...rests, ...stops]);
    const failed = ends.find((end) => end.status === "rejected");
    if (failed) throw failed.reason;
  }

  /** The tabs of the project go on as after a new start of the app. */
  async bringBack(id: string): Promise<void> {
    // What was started while the old programs end would end with them. Whoever has put the project aside hears of a failure.
    await this.ending.get(id)?.catch(() => undefined);
    const { store } = this;
    const project = store.project(id);
    if (!project.inactive) return;
    restCommands(store, id);
    store.update((state) => {
      delete project.inactive;
      for (const tab of state.tabs) if (tab.projectId === id && tab.kind === "terminal") delete tab.agentEnded;
      state.activeProjectId = id;
    });
  }

  handlers(): Pick<CoreHandlers, "setProjectInactive"> {
    return {
      setProjectInactive: async (id, inactive) => {
        if (keepWish(this.store, id, inactive ? "rest" : "return")) return;
        await (inactive ? this.putAside(id) : this.bringBack(id));
      },
    };
  }
}
