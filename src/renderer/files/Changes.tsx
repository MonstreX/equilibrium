import type { GitFileChange } from "@shared/git";
import { t } from "@shared/texts";
import type { GitStatus, Project } from "@shared/types";
import { useState } from "react";
import { IconButton } from "../components/IconButton";
import { ask, bridge, changeSettings, send, showError, useSettings } from "../state";
import { ChangeTree, type OnTick, TickBox } from "./ChangeTree";
import { CommitBox } from "./CommitBox";
import { MergeState } from "./MergeState";
import { loadStatus } from "./store";
import { isAlone, tickOf, withWanted } from "./ticks";

/** The changes with what the user has just ticked: it is shown at once, and goes back if git refuses. */
function useTicks(projectId: string, changes: GitFileChange[]) {
  const [wanted, setWanted] = useState<ReadonlyMap<string, boolean>>(new Map());
  const tick: OnTick = async (files, isOn) => {
    const [only] = files;
    const words = t().gitPanel;
    if (files.length === 1 && only.status === "U" && isOn) {
      const question = { title: words.solvedTitle(only.path), text: words.solvedText, action: words.solved };
      if (!(await ask(question))) return;
    }
    const paths = files.filter((file) => files.length === 1 || !isAlone(file)).map(({ path }) => path);
    const mine = new Map(paths.map((path) => [path, isOn]));
    setWanted((before) => new Map([...before, ...mine]));
    await bridge.invoke("gitStage", projectId, paths, isOn).catch(showError);
    await loadStatus(projectId);
    // Unless another click has come meanwhile for the same file.
    setWanted((now) => new Map([...now].filter(([path, state]) => mine.get(path) !== state)));
  };
  return { shown: withWanted(changes, wanted), tick };
}

/** What differs from the last commit, and what of it goes into the next one. */
export function Changes({ project, status }: { project: Project; status: GitStatus }) {
  const words = t().gitPanel;
  const isTree = useSettings().changesLook === "tree";
  const { shown, tick } = useTicks(project.id, status.changes);
  const ticked = shown.filter(({ staged }) => staged).length;
  const inConflict = shown.filter((change) => change.status === "U" && !change.staged);
  const others = shown.filter((change) => !inConflict.includes(change));
  const merging = status.merging && { conflicts: inConflict.length };
  return (
    <>
      {merging && <MergeState project={project} conflicts={merging.conflicts} />}
      <div className="changes__bar">
        <TickBox label={words.tickAll} tick={tickOf(shown)} onTick={(isOn) => tick(shown, isOn)} />
        <h3 className="changes__count">{words.ticked(ticked, shown.length)}</h3>
        {shown.length > 0 && (
          <button type="button" className="button" onClick={() => send("openDiff", project.id, null)}>
            {t().changes.showAll}
          </button>
        )}
        <IconButton
          icon={isTree ? "queue" : "folder"}
          label={isTree ? words.asList : words.asTree}
          onClick={() => changeSettings({ changesLook: isTree ? "list" : "tree" })}
        />
      </div>
      <div className="changes__list">
        {shown.length === 0 && <p className="git-note">{t().changes.none}</p>}
        {inConflict.length > 0 && (
          <section aria-label={words.conflictsTitle}>
            <h4 className="branches__title">{words.conflictsTitle}</h4>
            <ChangeTree projectId={project.id} commit={null} changes={inConflict} onTick={tick} />
          </section>
        )}
        <ChangeTree projectId={project.id} commit={null} changes={others} onTick={tick} />
      </div>
      <CommitBox project={project} ticked={ticked} outside={status.stagedOutside ?? 0} merging={merging} />
    </>
  );
}
