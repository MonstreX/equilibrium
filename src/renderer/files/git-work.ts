import type { GitBranch, GitPushed } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { create } from "zustand";
import { ask, bridge, showError, showNotice, useView } from "../state";
import { refreshFiles } from "./store";

/** What git does for the user right now. Going to a branch is not stopped half way. */
export type GitWork = "switch" | "fetch" | "pull" | "push";
export const canStop = (work: GitWork): boolean => work !== "switch";

interface Running {
  work: GitWork;
  /** The user has stopped it, so its failure is no news. */
  stopped?: boolean;
}

/** By project: it goes on while the user is elsewhere. */
export const useGitWork = create<Record<string, Running | undefined>>(() => ({}));

/** One thing at a time; the buttons are not there meanwhile. Tells whether it was done. */
async function during(projectId: string, work: GitWork, action: () => Promise<void>): Promise<boolean> {
  if (useGitWork.getState()[projectId]) {
    showNotice(t().gitPanel.isBusy);
    return false;
  }
  useGitWork.setState({ [projectId]: { work } });
  try {
    await action();
    return true;
  } catch (error) {
    if (!useGitWork.getState()[projectId]?.stopped) showError(error);
    return false;
  } finally {
    useGitWork.setState({ [projectId]: undefined });
    refreshFiles(projectId);
  }
}

export function stopGit(projectId: string): void {
  const running = useGitWork.getState()[projectId];
  if (!running) return;
  useGitWork.setState({ [projectId]: { ...running, stopped: true } });
  bridge.invoke("gitStop", projectId).catch(showError);
}

const AT_WORK = ["working", "attention", "background"];

/** It changes the files under the programs that work with them, so the user is asked before. */
async function mayChangeFiles(project: Project, title: string, action: string): Promise<boolean> {
  const { app, tabStates } = useView.getState();
  const busy = app?.tabs.filter(({ id, projectId }) => projectId === project.id && AT_WORK.includes(tabStates[id]));
  if (!busy?.length) return true;
  return ask({ title, text: t().changes.switchText(busy.map((tab) => tab.title).join(", ")), action });
}

export async function goToBranch(project: Project, { name, remote }: GitBranch): Promise<void> {
  const words = t().changes;
  if (!(await mayChangeFiles(project, words.switchTitle(name), words.switch))) return;
  const go = () =>
    remote ? bridge.invoke("gitCheckout", project.id, name, remote) : bridge.invoke("gitCheckout", project.id, name);
  await during(project.id, "switch", go);
}

export const beginBranch = (project: Project, name: string): Promise<boolean> =>
  during(project.id, "switch", () => bridge.invoke("gitNewBranch", project.id, name));

export async function fetchAll(project: Project): Promise<void> {
  const isDone = await during(project.id, "fetch", () => bridge.invoke("gitFetch", project.id));
  if (isDone) showNotice(t().gitPanel.fetched);
}

export async function pull(project: Project): Promise<void> {
  const words = t().gitPanel;
  if (!(await mayChangeFiles(project, words.pullTitle, words.names.pull))) return;
  await during(project.id, "pull", async () => {
    const count = await bridge.invoke("gitPull", project.id);
    showNotice(count > 0 ? words.pulled(count) : words.nothingPulled);
  });
}

export async function push(project: Project, { remote, branch, hash }: GitPushed): Promise<void> {
  const isDone = await during(project.id, "push", () => bridge.invoke("gitPush", project.id, { remote, branch, hash }));
  if (isDone) showNotice(t().gitPanel.pushed(`${remote}/${branch}`));
}
