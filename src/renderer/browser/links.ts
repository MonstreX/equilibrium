import { isServer } from "@shared/env";
import { localPage } from "@shared/sites";
import type { AppState, Tab } from "@shared/types";
import { bridge, send, showError, useView } from "../state";

/** The browser tab where this server is open already: a click must not add one more every time. */
export function tabOfServer({ tabs }: Pick<AppState, "tabs">, projectId: string, url: string): Tab | undefined {
  const { origin } = new URL(url);
  return tabs.find(
    (tab) =>
      tab.projectId === projectId &&
      tab.kind === "browser" &&
      URL.canParse(tab.url) &&
      new URL(tab.url).origin === origin,
  );
}

/** Runs the opening of something in the window, with what has to be done before and after it. */
export type Around = (opening: () => Promise<unknown>) => Promise<unknown>;

const simply: Around = (opening) => opening();

/**
 * A page of the user's own computer opens in the project, everything else in the usual browser of the user. That one
 * does not reach a page of a server, whatever the settings say.
 */
export function openWeb(link: string, projectId?: string, around = simply): void {
  const { app } = useView.getState();
  const project = projectId ?? app?.activeProjectId;
  const page = localPage(link);
  const isThere = app?.projects.some(({ id, env }) => id === project && isServer(env));
  if (!app || !(app.settings.localLinks || isThere) || !project || !page) {
    send("openLink", page ?? link);
    return;
  }
  around(async () => {
    const tab = tabOfServer(app, project, page);
    if (!tab) return bridge.invoke("openBrowser", project, page);
    await bridge.invoke("setActiveTab", project, tab.id);
    return bridge.invoke("browserNavigate", tab.id, page);
  }).catch(showError);
}
