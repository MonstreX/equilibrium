import type { GitBranches, GitLastCommit } from "@shared/git";
import { t } from "@shared/texts";
import type { GitStatus, Project } from "@shared/types";
import { useState } from "react";
import { Menu, MenuGroup, MenuItem } from "../components/Menu";
import { Icon } from "../icons/Icon";
import { stashPop, undoCommit } from "./git-work";
import { useLastCommit } from "./last-commit";
import { MergeDialog } from "./MergeDialog";
import { askPull } from "./pull";
import { StashDialog } from "./StashDialog";
import type { GitAction } from "./server-actions";

/** Why the last commit cannot be undone; `undefined` if it can. */
function whyNoUndo(last: GitLastCommit | null | undefined): string | undefined {
  const words = t().gitPanel;
  if (!last) return words.amendNone;
  if (last.isOnServer) return words.amendOnServer;
  if (last.parents === 0) return words.undoFirst;
  return last.parents > 1 ? words.undoMerge : undefined;
}

interface Props {
  project: Project;
  status: GitStatus;
  known: GitBranches;
  /** Fetch, Pull and Push. */
  actions: GitAction[];
  isOff: boolean;
  onNew(): void;
}

interface ItemsProps extends Props {
  onMerge(): void;
  onStash(): void;
}

/** Read only when the menu is opened: nobody looks at most of it. */
function Items({ project, status, known, actions, isOff, onNew, onMerge, onStash }: ItemsProps) {
  const words = t().gitPanel;
  const last = useLastCommit(project.id);
  const busy = isOff ? words.isBusy : undefined;
  const merging = status.merging && words.isMerging;
  const noBranch = status.branch === null ? t().git.notOnBranch : undefined;
  const noServer = known.remotes.length === 0 ? t().git.noRemote : undefined;
  const noChanges = status.changes.length === 0 ? t().changes.none : undefined;
  return (
    <>
      <MenuGroup>
        {actions.map(({ id, icon, name, reason, count, run }) => (
          <MenuItem key={id} icon={icon} reason={busy ?? reason} note={count ? `${count}` : undefined} onSelect={run}>
            {name}
          </MenuItem>
        ))}
        <MenuItem icon="pull" reason={busy ?? noServer ?? noBranch} onSelect={() => void askPull(project.id)}>
          {words.pullMenu}
        </MenuItem>
      </MenuGroup>
      <MenuGroup>
        <MenuItem icon="plus" reason={busy} onSelect={onNew}>
          {words.newBranch}
        </MenuItem>
        <MenuItem icon="branch" reason={busy ?? merging ?? noBranch} onSelect={onMerge}>
          {words.mergeMenu}
        </MenuItem>
      </MenuGroup>
      <MenuGroup>
        <MenuItem icon="archive" reason={busy ?? merging ?? noChanges} onSelect={onStash}>
          {words.stashMenu}
        </MenuItem>
        <MenuItem
          icon="redo"
          reason={busy ?? merging ?? (known.hasStash ? undefined : t().git.noStash)}
          onSelect={() => void stashPop(project)}
        >
          {words.stashPop}
        </MenuItem>
      </MenuGroup>
      <MenuGroup>
        <MenuItem
          icon="undo"
          reason={busy ?? merging ?? whyNoUndo(last)}
          onSelect={() => last && void undoCommit(project.id, last)}
        >
          {words.undo}
        </MenuItem>
      </MenuGroup>
    </>
  );
}

/** What is needed less often than the buttons beside it. */
export function MoreMenu(props: Props) {
  const { project, status, known } = props;
  const [asked, setAsked] = useState<"merge" | "stash" | null>(null);
  const close = () => setAsked(null);
  return (
    <>
      <Menu label={t().gitPanel.more} icon={<Icon name="more" />}>
        <Items {...props} onMerge={() => setAsked("merge")} onStash={() => setAsked("stash")} />
      </Menu>
      {asked === "merge" && status.branch && (
        <MergeDialog project={project} branch={status.branch} known={known} onClose={close} />
      )}
      {asked === "stash" && <StashDialog project={project} onClose={close} />}
    </>
  );
}
