import type { AgentWatch } from "./ipc/agent-watch";
import type { BrowserDesk } from "./ipc/browser";
import type { FileDesk } from "./ipc/files";
import { followMachine, leaveMachine } from "./ipc/machine-projects";
import type { Control } from "./link/server";
import type { Store } from "./store";
import type { Terminals } from "./terminal/terminals";

/** The refusal of another program may stop the end of Windows. */
const END_REFUSED_MS = 60_000;

export interface Parts {
  store: Pick<Store, "state" | "update" | "saveNow" | "flushAtQuit">;
  terminals: Pick<Terminals, "windowLost">;
  agents: Pick<AgentWatch, "pause" | "resume" | "seal">;
  files: Pick<FileDesk, "placeOnDisk">;
  browser: Pick<BrowserDesk, "remote" | "pageAt" | "pageOpens">;
}

function saveAtQuit(store: Parts["store"]): void {
  try {
    store.flushAtQuit();
  } catch (error) {
    console.error(error);
  }
}

export interface CoreControl extends Control {
  /** The connection to the app is lost. */
  appLost(): void;
}

/** What the app itself asks of the core. */
export function createControl(
  { store, terminals, agents, files, browser }: Parts,
  quit: () => Promise<void>,
): CoreControl {
  /** Set while Windows may be shutting down. */
  let refused: NodeJS.Timeout | undefined;
  return {
    state: () => store.state,
    setWindow: (size) =>
      store.update((state) => {
        state.window = size;
      }),
    followMachine: (machineId, projects) => followMachine(store, machineId, projects),
    leaveMachine: (machineId, isLeft) => leaveMachine(store, machineId, isLeft),
    windowLost: () => terminals.windowLost(),
    mayEnd: () => {
      agents.pause();
      clearTimeout(refused);
      refused = setTimeout(() => {
        refused = undefined;
        agents.resume();
        // `appLost` may have taken it for the end of Windows.
        store.update((state) => {
          state.open = true;
        });
      }, END_REFUSED_MS);
      // Windows may end this process before the app gets to say anything more.
      store.saveNow();
    },
    appLost: () => {
      terminals.windowLost();
      browser.remote.lost();
      // Windows ends the app before its last message has got out.
      if (refused) saveAtQuit(store);
    },
    ending: () => {
      agents.seal();
      store.flushAtQuit();
    },
    placeOnDisk: (projectId, path) => files.placeOnDisk(projectId, path),
    browserDone: (orderId, outcome) => browser.remote.done(orderId, outcome),
    pageAt: (tabId, url, title) => browser.pageAt(tabId, url, title),
    pageOpens: (tabId, url) => browser.pageOpens(tabId, url),
    quit,
  };
}
