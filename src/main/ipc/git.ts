import type { Project } from "@shared/types";
import { gitBranches, gitDiff, gitLog } from "../git/git";
import type { GitWatcher } from "../git/watch";
import { type GitWriter, gitCheckout } from "../git/write";
import type { Store } from "../store";
import type { CoreHandlers } from "./dispatch";

/** The repositories of the projects. What their files are in the eyes of git is told by `FileDesk`. */
export class GitDesk {
  constructor(
    private readonly store: Pick<Store, "project">,
    private readonly watcher: Pick<GitWatcher, "look">,
    private readonly writer: GitWriter,
  ) {}

  handlers() {
    /** Reads something in the project's folder. */
    const within =
      <A extends unknown[], R>(action: (env: Project["env"], path: string, ...args: A) => R) =>
      (projectId: string, ...args: A): R => {
        const { env, path } = this.store.project(projectId);
        return action(env, path, ...args);
      };
    return {
      gitBranches: within(gitBranches),
      gitLog: within(gitLog),
      gitDiff: within(gitDiff),
      gitCheckout: async (projectId, branch) => {
        const project = this.store.project(projectId);
        await gitCheckout(this.writer, project.env, project.path, branch);
        await this.watcher.look(project);
      },
    } satisfies Partial<CoreHandlers>;
  }
}
