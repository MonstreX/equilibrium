import type { GitBranches } from "@shared/git";
import { t } from "@shared/texts";
import type { GitStatus, Project } from "@shared/types";
import type { IconName } from "../icons/Icon";
import { askPush, fetchAll, pull } from "./git-work";

/** Something that can be done, or the reason why it cannot be done now. */
export interface GitAction {
  id: string;
  icon: IconName;
  name: string;
  hint: string;
  reason?: string;
  /** Commits that wait for it. */
  count?: number;
  run(): void;
}

/** Fetch, Pull and Push, for the buttons and for the menu. */
export function serverActions(project: Project, status: GitStatus, known: GitBranches | null): GitAction[] {
  const { branch, upstream, ahead = 0, behind = 0 } = status;
  const words = t().gitPanel;
  const noServer = known?.remotes.length === 0 ? t().git.noRemote : undefined;
  const noBranch = branch === null ? t().git.notOnBranch : undefined;
  const noUpstream = upstream ? undefined : t().git.noUpstream(branch ?? "");
  return [
    {
      ...{ id: "fetch", icon: "cloud", name: words.names.fetch, hint: words.fetchHint },
      ...{ reason: noServer, run: () => void fetchAll(project) },
    },
    {
      ...{ id: "pull", icon: "down", name: words.names.pull, hint: t().status.behind(behind), count: behind },
      ...{ reason: noBranch ?? (noUpstream && (noServer ?? noUpstream)), run: () => void pull(project) },
    },
    {
      ...{ id: "push", icon: "up", name: words.names.push, count: ahead },
      hint: upstream ? t().status.ahead(ahead) : words.noUpstreamYet,
      ...{ reason: noServer ?? noBranch, run: () => void askPush(project.id) },
    },
  ];
}
