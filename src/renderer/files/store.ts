import type { GitStatus } from "@shared/types";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { bridge, changeSettings, settingsNow, useView } from "../state";

/** Of the view of git. */
export type GitTab = "changes" | "commits";

interface FilesView {
  status: Record<string, GitStatus>;
  /** Why the state of git could not be read the last time; the state before that stays. */
  problem: Record<string, string>;
  /** Grows when the files of a project may have changed; open folders and files are then read again. */
  version: Record<string, number>;
  /** Open folders of each project. */
  expanded: Record<string, string[]>;
  /** Line a file tab is asked to show; gone once it has been shown. */
  lines: Record<string, number>;
  /** Tabs with a document that is shown as its plain text. */
  source: Record<string, boolean>;
  /** What the side panel shows. */
  panel: "files" | "git";
  gitTab: GitTab;
  /** The list of commits has those of all branches. */
  allBranches: boolean;
  /** By project: the commit that is shown below the list. */
  chosenCommit: Record<string, string | null>;
  /** How high it is there, once the user has changed it. */
  detailsHeight: number | null;
}

export const useFiles = create<FilesView>(() => ({
  ...{ status: {}, problem: {}, version: {}, expanded: {}, lines: {} },
  source: {},
  panel: "files",
  gitTab: "changes",
  ...{ allBranches: false, chosenCommit: {}, detailsHeight: null },
}));

/** Changes of files are reported by nobody, so what is on the screen is read again from time to time. */
export const PERIOD_MS = 5000;

export const useVersion = (projectId: string) => useFiles((view) => view.version[projectId] ?? 0);

/** The same for the content on the screen, which may change while the state of git stays as it is. */
export function useLiveVersion(projectId: string): string {
  const version = useVersion(projectId);
  const [period, setPeriod] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hasFocus()) setPeriod((before) => before + 1);
    }, PERIOD_MS);
    return () => clearInterval(timer);
  }, []);
  return `${version} ${period}`;
}

/** Has everything read again that depends on the files or the repository of a project. */
export function markChanged(projectId: string): void {
  useFiles.setState(({ version }) => ({ version: { ...version, [projectId]: (version[projectId] ?? 0) + 1 } }));
}

async function readStatus(projectId: string): Promise<void> {
  try {
    const status = await bridge.invoke("gitStatus", projectId);
    const { status: known, problem } = useFiles.getState();
    const before = known[projectId];
    if (problem[projectId]) useFiles.setState({ problem: { ...problem, [projectId]: "" } });
    if (JSON.stringify(before) === JSON.stringify(status)) return;
    useFiles.setState((view) => ({ status: { ...view.status, [projectId]: status } }));
    if (before) markChanged(projectId);
  } catch (error) {
    useFiles.setState(({ problem }) => ({ problem: { ...problem, [projectId]: (error as Error).message } }));
  }
}

interface Reading {
  /** It was asked for once more meanwhile. */
  again: boolean;
  done: Promise<void>;
}
const reading = new Map<string, Reading>();

/** Reads the state of git, and comes back when it is known as it was at the call. A failure is shown in the panel. */
export function loadStatus(projectId: string): Promise<void> {
  const running = reading.get(projectId);
  if (running) {
    // The answer that is about to come may be about the time before the change.
    running.again = true;
    return running.done;
  }
  const own: Reading = { again: true, done: Promise.resolve() };
  const read = async () => {
    while (own.again) {
      own.again = false;
      await readStatus(projectId);
    }
    reading.delete(projectId);
  };
  reading.set(projectId, own);
  own.done = read();
  return own.done;
}

function showPanel(panel: FilesView["panel"]): void {
  useFiles.setState({ panel });
  changeSettings({ rightHidden: false });
}

export const openGit = () => showPanel("git");
export const openGitTab = (gitTab: GitTab) => useFiles.setState({ gitTab });

/** Shows files or git; what is on the screen already goes away. */
export function togglePanel(panel: FilesView["panel"]): void {
  if (!settingsNow().rightHidden && useFiles.getState().panel === panel) changeSettings({ rightHidden: true });
  else showPanel(panel);
}

/** Keeps the state of git fresh for the project on the screen: the title bar always shows it. */
export function useFreshStatus(projectId: string | null): void {
  useEffect(() => {
    if (!projectId) return;
    void loadStatus(projectId);
    const timer = setInterval(() => {
      if (document.hasFocus()) void loadStatus(projectId);
    }, PERIOD_MS);
    return () => clearInterval(timer);
  }, [projectId]);
}

/** Something has probably changed the files: shows them as they are now. */
export function refreshFiles(projectId: string): void {
  markChanged(projectId);
  void loadStatus(projectId);
}

export function toggleFolder(projectId: string, path: string): void {
  useFiles.setState(({ expanded }) => {
    const open = expanded[projectId] ?? [];
    const next = open.includes(path) ? open.filter((folder) => folder !== path) : [...open, path];
    return { expanded: { ...expanded, [projectId]: next } };
  });
}

function askForLine(tabId: string, line: number | undefined): void {
  useFiles.setState(({ lines: { [tabId]: _, ...others } }) => ({
    lines: line ? { ...others, [tabId]: line } : others,
  }));
}

export const lineShown = (tabId: string): void => askForLine(tabId, undefined);

export function showSource(tabId: string, shown: boolean): void {
  useFiles.setState(({ source }) => ({ source: { ...source, [tabId]: shown } }));
}

/** Opens a file of the project, or any other one by its full path. */
export async function openFile(projectId: string, path: string, line?: number): Promise<void> {
  const { id } = await bridge.invoke("openFile", projectId, path);
  askForLine(id, line);
  // Only the plain text has numbers of lines.
  if (line) showSource(id, true);
}

export function connectFiles(): void {
  bridge.on("gitChanged", ({ projectId }) => refreshFiles(projectId));
  // A command or an agent has just finished its work.
  bridge.on("tabState", ({ tabId, state }) => {
    if (state === "working") return;
    const tab = useView.getState().app?.tabs.find(({ id }) => id === tabId);
    if (tab) refreshFiles(tab.projectId);
  });
  window.addEventListener("focus", () => {
    const active = useView.getState().app?.activeProjectId;
    if (active) refreshFiles(active);
  });
}
