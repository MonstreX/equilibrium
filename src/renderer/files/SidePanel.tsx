import { partsOf, sideOf } from "@shared/arrangement";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useEffect, useState } from "react";
import { IconButton } from "../components/IconButton";
import { Resizer } from "../components/Resizer";
import { useGoneServer } from "../machines";
import { useSettings } from "../state";
import { Branch } from "./Branch";
import { FolderContent } from "./FileTree";
import { GitPanel } from "./GitPanel";
import { refreshFiles, useFiles } from "./store";

/** Files and git of the active project. */
export function SidePanel({ project }: { project: Project }) {
  const { rightWidth, arrangement } = useSettings();
  const isGone = useGoneServer(project) !== undefined;
  const side = sideOf(arrangement, "files");
  const [width, setWidth] = useState<number | null>(null);
  const view = useFiles(({ panel }) => panel);
  const setView = (panel: typeof view) => useFiles.setState({ panel });
  useEffect(() => {
    if (rightWidth) setWidth(null);
  }, [rightWidth]);

  return (
    <aside
      className={`side-panel side-panel--${side}`}
      style={{ inlineSize: width ?? rightWidth, order: partsOf(arrangement).indexOf("files") }}
      data-sort-id="files"
      aria-label={t().files.panel}
    >
      <header className="side-panel__header" data-panel-header title={t().project.movePanel}>
        <button
          type="button"
          className="side-panel__view"
          aria-pressed={view === "files"}
          onClick={() => setView("files")}
        >
          {t().files.files}
        </button>
        <button type="button" className="side-panel__view" aria-pressed={view === "git"} onClick={() => setView("git")}>
          Git
        </button>
        {view === "files" && <Branch projectId={project.id} />}
        <IconButton
          icon="refresh"
          label={t().files.refreshFiles}
          title={t().files.refresh}
          className="side-panel__refresh"
          onClick={() => refreshFiles(project.id)}
        />
      </header>
      <div className="side-panel__content">
        {isGone && <p className="side-panel__note">{t().servers.gone}</p>}
        {!isGone && view === "files" && <FolderContent key={project.id} project={project} path="" />}
        {!isGone && view === "git" && <GitPanel key={project.id} project={project} />}
      </div>
      <Resizer name="rightWidth" max={900} side={side === "left" ? "right" : "left"} onResize={setWidth} />
    </aside>
  );
}
