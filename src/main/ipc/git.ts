import type { Project } from "@shared/types";
import { gitCheckout, gitFetch, gitNewBranch, gitPull, gitPush } from "../git/actions";
import { gitBranches, gitToPush } from "../git/branches";
import { gitCommit, gitLastCommit, gitStage, gitUndoCommit } from "../git/commit";
import { gitDiff } from "../git/git";
import { gitCommitDetails, gitHistory } from "../git/history";
import { gitAbortMerge, gitMerge, gitStash, gitStashPop } from "../git/merge";
import { gitPullDiff, gitPullWay, gitSendPull, gitToPull } from "../git/pull-request";
import type { GitWatcher } from "../git/watch";
import type { GitWriter } from "../git/write";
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
    /** Changes the repository, and has the window look at it: also a failure may have come after half of the way. */
    const writing =
      <A extends unknown[], R>(
        action: (writer: GitWriter, env: Project["env"], path: string, ...args: A) => Promise<R>,
      ) =>
      async (projectId: string, ...args: A): Promise<R> => {
        const project = this.store.project(projectId);
        try {
          return await action(this.writer, project.env, project.path, ...args);
        } finally {
          await this.watcher.look(project);
        }
      };
    return {
      gitBranches: within(gitBranches),
      gitHistory: within(gitHistory),
      gitCommitDetails: within(gitCommitDetails),
      gitDiff: within(gitDiff),
      gitToPush: within(gitToPush),
      gitToPull: within(gitToPull),
      gitPullDiff: within(gitPullDiff),
      gitPullWay: within(gitPullWay),
      gitLastCommit: within(gitLastCommit),
      gitCheckout: writing(gitCheckout),
      gitNewBranch: writing(gitNewBranch),
      gitStage: writing(gitStage),
      gitCommit: writing(gitCommit),
      gitUndoCommit: writing(gitUndoCommit),
      gitMerge: writing(gitMerge),
      gitAbortMerge: writing(gitAbortMerge),
      gitStash: writing(gitStash),
      gitStashPop: writing(gitStashPop),
      gitFetch: writing(gitFetch),
      gitPull: writing(gitPull),
      gitPush: writing(gitPush),
      gitSendPull: writing(gitSendPull),
      gitStop: within((env, path) => this.writer.stop(env, path)),
    } satisfies Partial<CoreHandlers>;
  }
}
