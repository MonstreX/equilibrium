import { partsOf, sideOf } from "@shared/arrangement";
import { t } from "@shared/texts";
import { useEffect, useState } from "react";
import { Icon } from "../icons/Icon";
import { SettingsLine } from "../settings/SettingsButton";
import { useSettings } from "../state";
import { useAddProject } from "./AddProject";
import { GroupDialog } from "./GroupDialog";
import { InactiveList } from "./InactiveList";
import { Menu, MenuGroup, MenuItem } from "./Menu";
import { ProjectList } from "./ProjectList";
import { Resizer } from "./Resizer";

export function Sidebar() {
  const { leftWidth, arrangement } = useSettings();
  const side = sideOf(arrangement, "projects");
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [grouping, setGrouping] = useState(false);
  const { places, dialog } = useAddProject();

  useEffect(() => {
    if (leftWidth) setDragWidth(null);
  }, [leftWidth]);

  return (
    <aside
      className={`sidebar sidebar--${side}`}
      style={{ inlineSize: dragWidth ?? leftWidth, order: partsOf(arrangement).indexOf("projects") }}
      data-sort-id="projects"
      aria-label={t().project.list}
    >
      <header className="sidebar__header" data-panel-header title={t().project.movePanel}>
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
      <SettingsLine place="projects" />
      <Resizer name="leftWidth" max={600} side={side === "left" ? "right" : "left"} onResize={setDragWidth} />
      {grouping && <GroupDialog onClose={() => setGrouping(false)} />}
      {dialog}
    </aside>
  );
}
