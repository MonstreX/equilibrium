import type { GitBranch, GitBranches } from "@shared/git";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useState } from "react";
import { Modal } from "../components/Dialogs";
import { BranchTree } from "./BranchTree";
import { merge } from "./git-work";

interface Props {
  project: Project;
  /** Where the commits go. */
  branch: string;
  known: GitBranches;
  onClose(): void;
}

/** The choice of a branch whose commits come into the current one. */
export function MergeDialog({ project, branch, known, onClose }: Props) {
  const words = t().gitPanel;
  const [chosen, setChosen] = useState<GitBranch>();
  const others = { ...known, branches: known.branches.filter(({ current }) => !current) };
  return (
    <Modal title={words.mergeTitle(branch)} onClose={onClose}>
      <p className="git-note">{words.mergeHint(branch)}</p>
      <BranchTree
        known={others}
        isMarked={(one) => one.name === chosen?.name && one.remote === chosen.remote}
        onChoose={setChosen}
      />
      <div className="modal__buttons">
        <button type="button" className="button" onClick={onClose}>
          {t().words.cancel}
        </button>
        <button
          type="button"
          className="button button--main"
          disabled={!chosen}
          onClick={() => {
            onClose();
            if (chosen) void merge(project, chosen);
          }}
        >
          {words.merge}
        </button>
      </div>
    </Modal>
  );
}
