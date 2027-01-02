import type { GitBranch, GitLastCommit, GitPushed, GitToPush } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { create } from "zustand";
import { ask, bridge, showError, showNotice, useView } from "../state";
import { draftOf, setDraft } from "./commit-draft";
import { openGitTab, refreshFiles } from "./store";

/** What git does for the user right now. What changes the files is not stopped half way. */
export type GitWork = "switch" | "fetch" | "pull" | "push" | "commit" | "merge" | "stash" | "undo";
const CAN_STOP: GitWork[] = ["fetch", "pull", "push", "commit"];
export const canStop = (work: GitWork): boolean => CAN_STOP.includes(work);

interface Running {
  work: GitWork;
  /** The user has stopped it, so its failure is no news. */
  stopped?: boolean;
}

/** By project: it goes on while the user is elsewhere. */
export const useGitWork = create<Record<string, Running | undefined>>(() => ({}));

/** One thing at a time; the buttons are not there meanwhile. Tells whether it was done. */
export async function during(projectId: string, work: GitWork, action: () => Promise<void>): Promise<boolean> {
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

/** At the commit that is there now, or `from` another one; then the files change. */
export async function beginBranch(project: Project, name: string, from?: string): Promise<boolean> {
  const words = t().changes;
  if (from && !(await mayChangeFiles(project, words.switchTitle(name), words.switch))) return false;
  return during(project.id, "switch", () =>
    from ? bridge.invoke("gitNewBranch", project.id, name, from) : bridge.invoke("gitNewBranch", project.id, name),
  );
}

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

export const commit = (projectId: string, message: string, amends?: string): Promise<boolean> =>
  during(projectId, "commit", () =>
    amends ? bridge.invoke("gitCommit", projectId, message, amends) : bridge.invoke("gitCommit", projectId, message),
  );

export async function merge(project: Project, { name, remote }: GitBranch): Promise<void> {
  const words = t().gitPanel;
  if (!(await mayChangeFiles(project, words.mergeNow(name), words.merge))) return;
  await during(project.id, "merge", async () => {
    const end = await (remote
      ? bridge.invoke("gitMerge", project.id, name, remote)
      : bridge.invoke("gitMerge", project.id, name));
    showNotice(words.mergeEnds[end]);
    if (end === "conflicts") openGitTab("changes");
  });
}

export async function abortMerge(project: Project): Promise<void> {
  await during(project.id, "merge", () => bridge.invoke("gitAbortMerge", project.id));
}

export async function stash(project: Project, message: string): Promise<void> {
  const words = t().gitPanel;
  if (!(await mayChangeFiles(project, words.stashTitle, words.stash))) return;
  await during(project.id, "stash", async () => {
    const isDone = await bridge.invoke("gitStash", project.id, message);
    showNotice(isDone ? words.stashed : t().changes.none);
  });
}

export async function stashPop(project: Project): Promise<void> {
  const words = t().gitPanel;
  if (!(await mayChangeFiles(project, words.popNow, words.stashPop))) return;
  await during(project.id, "stash", async () => {
    await bridge.invoke("gitStashPop", project.id);
    showNotice(words.popped);
  });
}

/** What was in the commit is ticked afterwards, and its message stands before what the user has typed since. */
export async function undoCommit(projectId: string, { hash, message }: GitLastCommit): Promise<void> {
  if (!(await during(projectId, "undo", () => bridge.invoke("gitUndoCommit", projectId, hash)))) return;
  setDraft(projectId, [message, draftOf(projectId)].filter((text) => text.trim()).join("\n\n"));
  openGitTab("changes");
}

/** What a Push would send and the user has still to agree to, by project. */
export const usePushAsked = create<Record<string, GitToPush | undefined>>(() => ({}));

export const closePush = (projectId: string): void => usePushAsked.setState({ [projectId]: undefined });

export const askPush = (projectId: string): Promise<void> =>
  bridge.invoke("gitToPush", projectId).then((what) => usePushAsked.setState({ [projectId]: what }), showError);

export async function push(project: Project, { remote, branch, hash }: GitPushed): Promise<void> {
  const isDone = await during(project.id, "push", () => bridge.invoke("gitPush", project.id, { remote, branch, hash }));
  if (isDone) showNotice(t().gitPanel.pushed(`${remote}/${branch}`));
}
