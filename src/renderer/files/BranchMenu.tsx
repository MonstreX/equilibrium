import type { GitBranches } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { Chevron } from "../components/Chevron";
import { closeMenu, Menu } from "../components/Menu";
import { Icon } from "../icons/Icon";
import { BranchTree } from "./BranchTree";
import { goToBranch } from "./git-work";

interface Props {
  project: Project;
  branch: string | null;
  known: GitBranches;
  /** With what the user has looked for in vain. */
  onNew(name: string): void;
}

/** The branch the project is on; a click shows all of them as a tree. */
export function BranchMenu({ project, branch, known, onNew }: Props) {
  const name = branch ?? t().changes.noBranch;
  return (
    <Menu
      label={t().files.branchIs(name)}
      className="git-head__branch"
      look="menu branches-menu"
      icon={
        <>
          <Icon name="branch" />
          <span className="git-head__name">{name}</span>
          <Chevron />
        </>
      }
    >
      <BranchTree
        known={known}
        isMarked={({ current }) => current === true}
        onChoose={(chosen, item) => {
          closeMenu(item);
          if (!chosen.current) void goToBranch(project, chosen);
        }}
        onNew={(wanted, item) => {
          closeMenu(item);
          onNew(wanted);
        }}
      />
    </Menu>
  );
}
