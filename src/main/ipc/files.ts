import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { inOneCase } from "@shared/env";
import { t } from "@shared/texts";
import type { DiffTab, FileTab, GitStatus, Project, Tab } from "@shared/types";
import { host } from "../env/host";
import { baseName, isLinuxLink, shellPath } from "../env/paths";
import { startProgram } from "../env/run";
import { existingFiles, ignoredFiles, listFolder, readContent, windowsPaths } from "../files/browse";
import { onDisk, placeInFolder, placeOf, relativeTo } from "../files/places";
import { searchFiles } from "../files/search";
import { gitBranches, gitCheckout, gitDiff, gitLines, gitLog, gitStatus } from "../git/git";
import type { GitWatcher } from "../git/watch";
import type { Store } from "../store";
import type { CoreHandlers } from "./dispatch";
import { pathsForTab } from "./paths";
import { addTab, setActiveTab } from "./tabs";

/** Shows the tab with the same content if there is one. */
function openOnce(store: Store, tab: FileTab | DiffTab, same: (tab: Tab) => boolean): Tab {
  const open = store.state.tabs.find((other) => other.projectId === tab.projectId && same(other));
  if (!open) return addTab(store, tab);
  setActiveTab(store, open.projectId, open.id);
  return open;
}

function diffTitle(commit: string | null, file: string | undefined): string {
  if (commit) return t().git.commit(commit.slice(0, 8));
  return file ? baseName(file) : t().git.changes;
}

/** Files and git of the projects. */
export class FileDesk {
  constructor(
    private readonly store: Store,
    private readonly watcher: Pick<GitWatcher, "look">,
  ) {}

  handlers() {
    const { store } = this;
    /** Runs an action on the project's folder. */
    const within =
      <A extends unknown[], R>(action: (env: Project["env"], path: string, ...args: A) => R) =>
      (projectId: string, ...args: A): R => {
        const { env, path } = store.project(projectId);
        return action(env, path, ...args);
      };
    return {
      openFile: (projectId, path) => this.openFile(projectId, path),
      openDiff: (projectId, commit, file) => this.openDiff(projectId, commit, file),
      listDir: within(listFolder),
      readFile: within(readContent),
      searchFiles: within(searchFiles),
      existingFiles: (tabId, names) => {
        const tab = store.tab(tabId);
        const { env, path } = store.project(tab.projectId);
        // What a program prints is named from the folder of its shell; the project may have a file of the same name.
        const cwd = tab.kind === "terminal" && tab.cwd ? [shellPath(env, tab.cwd)] : [];
        return existingFiles(env, path, names, [...cwd, path]);
      },
      projectPathsFor: (tabId, paths) => {
        const { env, path } = store.project(store.tab(tabId).projectId);
        return pathsForTab(store, tabId, windowsPaths(env, path, paths));
      },
      openInEditor: within(async (env, project, path: string) => {
        const editor = store.state.settings.editor || host.editor();
        if (!editor) throw new Error(t().shell.noEditor(t().settings.items.editor));
        await startProgram(editor, [await onDisk(env, project, placeOf(env, project, path))]);
      }),
      gitStatus: (projectId) => this.status(projectId),
      gitBranches: within(gitBranches),
      gitLog: within(gitLog),
      gitDiff: within(gitDiff),
      gitCheckout: async (projectId, branch) => {
        const project = store.project(projectId);
        await gitCheckout(project.env, project.path, branch);
        await this.watcher.look(project);
      },
    } satisfies Partial<CoreHandlers>;
  }

  /** The path of a file of the project as Windows sees it. */
  async placeOnDisk(projectId: string, path: string): Promise<string> {
    const { env, path: project } = this.store.project(projectId);
    const place = await placeInFolder(env, project, placeOf(env, project, path));
    // The Explorer itself would say nothing.
    await lstat(place).catch((error: NodeJS.ErrnoException) => {
      if (!isLinuxLink(error)) throw new Error(t().disk.fileNotFound(path));
    });
    return place;
  }

  private async status(projectId: string): Promise<GitStatus> {
    const { env, path } = this.store.project(projectId);
    const [known, lines] = await Promise.all([gitStatus(env, path), gitLines(env, path)]);
    if (!known.isRepo) return known;
    const status = lines ? { ...known, lines } : known;
    const names = this.store.state.tabs.flatMap((tab) =>
      tab.kind === "file" && tab.projectId === projectId
        ? (relativeTo(env, path, placeOf(env, path, tab.path)) ?? [])
        : [],
    );
    const found = await ignoredFiles(env, path, names);
    // A rule also matches the name of a file that is gone. A link counts itself, wherever it leads.
    const exists = (name: string) =>
      this.placeOnDisk(projectId, name).then(
        () => true,
        () => false,
      );
    const there = await Promise.all(found.map(exists));
    const ignored = found.filter((_, index) => there[index]);
    return ignored.length > 0 ? { ...status, ignored } : status;
  }

  private openFile(projectId: string, path: string): Tab {
    const { env, path: root } = this.store.project(projectId);
    // Refuses a path that must not be opened before a tab for it exists.
    const place = placeOf(env, root, path);
    // Agents name files by full paths, and the tree by those inside of the project.
    const name = relativeTo(env, root, place) || place;
    const spelling = (one: string) => inOneCase(env, one);
    const tab: FileTab = { id: randomUUID(), projectId, kind: "file", title: baseName(name), path: name };
    return openOnce(this.store, tab, (other) => other.kind === "file" && spelling(other.path) === spelling(name));
  }

  private openDiff(projectId: string, commit: string | null, file: string | undefined): Tab {
    this.store.project(projectId);
    const tab: DiffTab = {
      ...{ id: randomUUID(), projectId, kind: "diff", title: diffTitle(commit, file) },
      ...{ commit, file },
    };
    return openOnce(
      this.store,
      tab,
      (other) => other.kind === "diff" && other.commit === commit && other.file === file,
    );
  }
}
