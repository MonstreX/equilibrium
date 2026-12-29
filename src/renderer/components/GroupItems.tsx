import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { moveToGroup } from "../groups";
import { GroupIcon } from "../icons/GroupIcon";
import { useView } from "../state";
import { MenuGroup, MenuItem, SubMenu } from "./Menu";

/** The part of the menu of a project that moves it into another group. */
export function GroupItems({ project, onNew }: { project: Project; onNew(): void }) {
  const groups = useView((view) => view.app?.groups) ?? [];
  const add = (
    <MenuItem icon="folderPlus" onSelect={onNew}>
      {t().group.add}
    </MenuItem>
  );
  if (groups.length === 0) return add;
  const current = project.groupId ?? null;
  const move = (id: string | null) => () => id !== current && moveToGroup(project.id, id);
  return (
    <SubMenu icon="folder" text={t().group.move}>
      <MenuGroup>
        {groups.map((group) => (
          <MenuItem
            key={group.id}
            icon={<GroupIcon {...group} />}
            chosen={group.id === current}
            onSelect={move(group.id)}
          >
            {group.name}
          </MenuItem>
        ))}
        <MenuItem icon="close" chosen={current === null} onSelect={move(null)}>
          {t().group.without}
        </MenuItem>
      </MenuGroup>
      <MenuGroup>{add}</MenuGroup>
    </SubMenu>
  );
}
