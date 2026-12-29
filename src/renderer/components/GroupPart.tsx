import { headId, type ProjectGroup } from "@shared/groups";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { type ReactNode, useRef, useState } from "react";
import { foldOthers } from "../groups";
import { GroupIcon } from "../icons/GroupIcon";
import { Icon } from "../icons/Icon";
import { ask, send } from "../state";
import { useAddProject } from "./AddProject";
import { Chevron } from "./Chevron";
import { GroupDialog } from "./GroupDialog";
import { GroupSigns, ProjectSigns } from "./GroupSigns";
import { HoverPreview, useHover } from "./HoverPreview";
import { Menu, MenuGroup, MenuItem, SubMenu } from "./Menu";
import { ProjectIcon } from "./ProjectIcon";

interface Props {
  group: ProjectGroup;
  projects: Project[];
  /** One of its projects is the open one. */
  active: boolean;
  onFold(folded: boolean): void;
  /** The cards of the projects. */
  children: ReactNode;
}

async function remove({ id, name }: ProjectGroup): Promise<void> {
  const { removeTitle, removeText } = t().group;
  if (await ask({ title: removeTitle(name), text: removeText, action: t().words.remove })) send("removeGroup", id);
}

/** So many projects the preview of a group has room for. */
const MOST = 12;

/** What a folded group hides: its projects and what their agents do. */
function Hidden({ name, projects }: { name: string; projects: Project[] }) {
  const left = projects.length - MOST;
  return (
    <>
      {/* The signs may leave little of it in the row. */}
      <p className="preview__title">{name}</p>
      {projects.length === 0 && <p className="preview__none">{t().group.empty}</p>}
      <ul>
        {projects.slice(0, MOST).map((project) => (
          <li key={project.id} className="preview__project">
            <span className="preview__name">
              <ProjectIcon project={project} />
              <span className="preview__title">{project.name}</span>
            </span>
            <ProjectSigns project={project} />
          </li>
        ))}
      </ul>
      {left > 0 && <p className="preview__more">{t().group.more(left)}</p>}
    </>
  );
}

/** A group in the sidebar. Folded, its row still shows what the agents of its projects do. */
export function GroupPart({ group, projects, active, onFold, children }: Props) {
  const { id, name, folded } = group;
  const [editing, setEditing] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const hover = useHover<HTMLDivElement>();
  const { places, dialog } = useAddProject(id);
  return (
    <li className="group" data-sort-id={id}>
      <div
        className={`group__head${active && folded ? " group__head--active" : ""}`}
        data-head-id={headId(id)}
        {...(folded && { "data-folded": "" })}
      >
        <div
          className="group__bar"
          ref={hover.anchor}
          onPointerEnter={hover.show}
          onPointerLeave={hover.hide}
          onPointerDown={hover.hide}
        >
          <button
            type="button"
            className="group__fold"
            aria-expanded={!folded}
            title={folded ? undefined : t().group.fold}
            onClick={() => onFold(!folded)}
            onContextMenu={(event) => {
              event.preventDefault();
              menu.current?.showPopover({ source: event.currentTarget });
            }}
          >
            <Chevron />
            <GroupIcon {...group} />
            <span className="group__name">{name}</span>
            <span className="group__count">{projects.length}</span>
          </button>
          {folded && <GroupSigns projects={projects} />}
          <Menu label={t().group.actions(name)} icon={<Icon name="more" />} listRef={menu}>
            <MenuGroup>
              <MenuItem icon="edit" onSelect={() => setEditing(true)}>
                {t().group.edit}
              </MenuItem>
              <MenuItem icon="fold" onSelect={() => foldOthers(id)}>
                {t().group.foldOthers}
              </MenuItem>
            </MenuGroup>
            <MenuGroup>
              <SubMenu icon="plus" text={t().project.add}>
                {places}
              </SubMenu>
            </MenuGroup>
            <MenuGroup>
              <MenuItem icon="trash" onSelect={() => void remove(group)}>
                {t().group.remove}
              </MenuItem>
            </MenuGroup>
          </Menu>
        </div>
        {!folded && projects.length === 0 && <p className="group__empty">{t().group.empty}</p>}
      </div>
      {folded && (
        <HoverPreview of={hover} className="preview preview--group">
          <Hidden name={name} projects={projects} />
        </HoverPreview>
      )}
      {!folded && projects.length > 0 && <ul className="group__projects">{children}</ul>}
      {editing && <GroupDialog group={group} onClose={() => setEditing(false)} />}
      {dialog}
    </li>
  );
}
