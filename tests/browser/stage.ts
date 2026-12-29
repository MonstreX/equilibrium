import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import { Store } from "../../src/main/store";
import type { Tab } from "../../src/shared/types";

/** A state with one project and two agents in it, new for every test. */
export interface Place {
  root: string;
  store: Store;
}

export function place(): Place {
  const now = {} as Place;
  beforeEach(() => {
    now.root = mkdtempSync(join(tmpdir(), "ade-unit-"));
    now.store = new Store(join(now.root, "data"), () => undefined);
    now.store.update((state) => {
      state.projects.push({
        ...{ id: "p", name: "p", path: now.root, env: "win", color: "#000000", provider: "claude" },
        ...{ accounts: {}, commands: [], allowedSites: ["known.com"] },
      });
      state.activeProjectId = "p";
      const chat = (id: string, title: string): Tab => ({
        ...{ id, projectId: "p", kind: "chat", title, provider: "claude", sessionId: id, options: {} },
      });
      state.tabs.push(chat("agent", "Chat"), chat("other", "Other"));
      state.activeTabs.p = "agent";
    });
  });
  afterEach(() => {
    now.store.flush();
    rmSync(now.root, { recursive: true, force: true });
  });
  return now;
}
