import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type KeyboardEvent, useId } from "react";
import { Icon } from "../icons/Icon";
import { Changes } from "./Changes";
import { Commits } from "./Commits";
import { GitHead } from "./GitHead";
import { type GitTab, useFiles } from "./store";

const TABS = [
  { id: "changes", icon: "edit" },
  { id: "commits", icon: "clock" },
] as const satisfies { id: GitTab; icon: string }[];

const openTab = (gitTab: GitTab) => useFiles.setState({ gitTab });

interface TabsProps {
  /** Of the element that shows the open one. */
  panelId: string;
  open: GitTab;
  /** How many files differ from the last commit. */
  changed: number;
}

function Tabs({ panelId, open, changed }: TabsProps) {
  const walk = ({ key, currentTarget }: KeyboardEvent<HTMLElement>) => {
    if (key !== "ArrowLeft" && key !== "ArrowRight") return;
    // There are two: each arrow leads to the other one.
    const index = TABS.findIndex(({ id }) => id !== open);
    openTab(TABS[index].id);
    currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[index].focus();
  };
  return (
    <div className="git-tabs" role="tablist" onKeyDown={walk}>
      {TABS.map(({ id, icon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          className={`git-tabs__tab git-tabs__tab--${id}`}
          aria-selected={id === open}
          aria-controls={panelId}
          tabIndex={id === open ? 0 : -1}
          onClick={() => openTab(id)}
        >
          <Icon name={icon} />
          <span>{t().gitPanel.tabs[id]}</span>
          {id === "changes" && changed > 0 && <span className="git-tabs__count">{changed}</span>}
        </button>
      ))}
    </div>
  );
}

export function GitPanel({ project }: { project: Project }) {
  const status = useFiles((view) => view.status[project.id]);
  const problem = useFiles((view) => view.problem[project.id]);
  const open = useFiles((view) => view.gitTab);
  const panelId = useId();
  // Git usually says itself what to do.
  if (problem) return <p className="side-panel__note side-panel__note--problem">{problem}</p>;
  if (!status) return null;
  if (!status.isRepo) return <p className="side-panel__note">{t().changes.notRepo}</p>;
  return (
    <div className="git-panel">
      <GitHead project={project} status={status} />
      <Tabs panelId={panelId} open={open} changed={status.changes.length} />
      <div className="git-panel__open" id={panelId} role="tabpanel" aria-label={t().gitPanel.tabs[open]}>
        {open === "changes" ? <Changes project={project} status={status} /> : <Commits project={project} />}
      </div>
    </div>
  );
}
