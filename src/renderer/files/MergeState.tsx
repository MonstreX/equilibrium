import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { ask } from "../state";
import { abortMerge, useGitWork } from "./git-work";

/** A merge that waits for the user: how many files are left to solve, and the way back. */
export function MergeState({ project, conflicts }: { project: Project; conflicts: number }) {
  const words = t().gitPanel;
  const isBusy = useGitWork((all) => all[project.id] !== undefined);
  const abort = async () => {
    const question = { title: words.abortTitle, text: words.abortText, action: words.abort };
    if (await ask(question)) await abortMerge(project);
  };
  return (
    <div className="merge-state" role="status">
      <p>{conflicts > 0 ? words.conflicts(conflicts) : words.mergeReady}</p>
      <button type="button" className="button" disabled={isBusy} onClick={() => void abort()}>
        {words.abort}
      </button>
    </div>
  );
}
