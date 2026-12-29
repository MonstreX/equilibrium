import { t } from "@shared/texts";
import { useFiles } from "./store";

/** The current branch of a project; nothing outside of a repository. */
export function Branch({ projectId }: { projectId: string }) {
  const branch = useFiles((view) => view.status[projectId]?.branch);
  if (!branch) return null;
  return (
    <span className="side-panel__branch" title={t().files.branchIs(branch)}>
      ⎇ {branch}
    </span>
  );
}
