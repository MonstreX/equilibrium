import { panesOf } from "@shared/panes";
import { t } from "@shared/texts";
import type { Project, Tab } from "@shared/types";
import { isUnheard } from "./machines";
import { ask, send, useView } from "./state";
import { isBusy } from "./terminal/pane-actions";

/**
 * Ends everything in the project, and asks first if something works there. Its tabs and conversations stay. Nobody knows
 * what works on a server that is not connected.
 */
export async function putAside(project: Project): Promise<void> {
  const { id, name } = project;
  const tabs = useView.getState().app?.tabs ?? [];
  const busy = tabs.filter((tab) => tab.projectId === id && isBusy([tab]));
  const { inactiveTitle, inactiveText, makeInactive } = t().project;
  const away = isUnheard(project);
  const text = away ? t().servers.inactiveLater : inactiveText(busy.map(({ title }) => title).join(", "));
  const mayAsk = away || busy.length > 0;
  const agreed = !mayAsk || (await ask({ title: inactiveTitle(name), text, action: makeInactive }));
  if (agreed) send("setProjectInactive", id, true);
}

/** So many tabs fit into the preview, and so many with all their lines. */
const MOST = 6;
const ROOMY = 3;

/** The tabs the preview has room for, and how many are left out. */
export function fitting(tabs: Tab[]): { shown: Tab[]; left: number; isDense: boolean } {
  return { shown: tabs.slice(0, MOST), left: Math.max(0, tabs.length - MOST), isDense: tabs.length > ROOMY };
}

/** What is known of a tab without opening it, for the preview of its project. */
export function detailsOf(tab: Tab, { tabs, project }: { tabs: Tab[]; project: Project }): string[] {
  const { draft, panes } = t().project.preview;
  if (tab.kind === "chat") return [tab.last ?? "", tab.draft ? draft(tab.draft) : ""].filter(Boolean);
  if (tab.kind === "browser") return [tab.url].filter(Boolean);
  if (tab.kind === "file") return [tab.path];
  if (tab.kind === "page") return [];
  if (tab.kind === "diff") return [tab.file ?? tab.commit?.slice(0, 8) ?? ""].filter(Boolean);
  const count = panesOf(tabs, tab).length;
  return [tab.cwd ?? project.path, count > 1 ? panes(count) : ""].filter(Boolean);
}
