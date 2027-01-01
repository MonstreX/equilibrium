import { partsOf, sideOf } from "@shared/arrangement";
import { t } from "@shared/texts";
import { useEffect, useState } from "react";
import { Icon } from "../icons/Icon";
import { changeSettings, useSettings } from "../state";
import { useAddProject } from "./AddProject";
import { GroupDialog } from "./GroupDialog";
import { IconButton } from "./IconButton";
import { InactiveList } from "./InactiveList";
import { Menu, MenuGroup, MenuItem } from "./Menu";
import { useOpening } from "./opening";
import { ProjectList } from "./ProjectList";
import { Resizer } from "./Resizer";

/**
 * The projects. Narrow, the panel shows only their icons, and opens over its neighbours while the pointer is on it. The
 * icons stay where they are then, so the pointer is still on the same project.
 */
export function Sidebar() {
  const { leftWidth, leftNarrow, arrangement } = useSettings();
  const { panel, stage, close, handlers } = useOpening<HTMLElement>(leftNarrow);
  const side = sideOf(arrangement, "projects");
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [grouping, setGrouping] = useState(false);
  const { places, dialog } = useAddProject();

  useEffect(() => {
    if (leftWidth) setDragWidth(null);
  }, [leftWidth]);

  const width = dragWidth ?? leftWidth;
  const looks = {
    closed: leftNarrow ? " sidebar__body--icons" : "",
    open: " sidebar__body--over",
    closing: " sidebar__body--over sidebar__body--closing",
  };
  const change = () => {
    close();
    changeSettings({ leftNarrow: !leftNarrow });
  };

  return (
    <aside
      ref={panel}
      className={`sidebar sidebar--${side}${leftNarrow ? " sidebar--narrow" : ""}`}
      style={{ inlineSize: leftNarrow ? undefined : width, order: partsOf(arrangement).indexOf("projects") }}
      data-sort-id="projects"
      aria-label={t().project.list}
      {...(leftNarrow && handlers)}
    >
      <div className={`sidebar__body${looks[stage]}`} style={{ inlineSize: stage === "closed" ? undefined : width }}>
        <header className="sidebar__header" data-panel-header title={t().project.movePanel}>
          <IconButton
            icon={leftNarrow ? "panelWide" : "panelNarrow"}
            className="sidebar__fold"
            label={leftNarrow ? t().project.widen : t().project.narrow}
            onClick={change}
          />
          <h1 className="sidebar__title">{t().project.list}</h1>
          <Menu label={t().project.add} icon={<Icon name="plus" />}>
            {places}
            <MenuGroup>
              <MenuItem icon="folderPlus" onSelect={() => setGrouping(true)}>
                {t().group.add}
              </MenuItem>
            </MenuGroup>
          </Menu>
        </header>
        <ProjectList />
        <InactiveList />
      </div>
      {!leftNarrow && (
        <Resizer name="leftWidth" max={600} side={side === "left" ? "right" : "left"} onResize={setDragWidth} />
      )}
      {grouping && <GroupDialog onClose={() => setGrouping(false)} />}
      {dialog}
    </aside>
  );
}
