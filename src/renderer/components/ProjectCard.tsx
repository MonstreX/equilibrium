import { isHost } from "@shared/env";
import { activePane } from "@shared/panes";
import { t } from "@shared/texts";
import type { Project } from "@shared/types";
import { useRef, useState } from "react";
import { envName } from "../accounts";
import { unsavedIn } from "../files/edits";
import { Icon } from "../icons/Icon";
import { putAside } from "../inactive";
import { splitPath } from "../paths";
import { ask, send, showError, useView } from "../state";
import { CommandsDialog } from "./CommandsDialog";
import { GroupDialog } from "./GroupDialog";
import { GroupItems } from "./GroupItems";
import { Menu, MenuGroup, MenuItem } from "./Menu";
import { ProjectDialog } from "./ProjectDialog";
import { ProjectIcon } from "./ProjectIcon";
import { ProjectSign } from "./ProjectSign";
import { TabUsage } from "./UsageView";

interface Props {
  project: Project;
  active: boolean;
}

/** The card of a project: what it is and how much its active tab has used. The tabs are only in the bar. */
export function ProjectCard({ project, active }: Props) {
  const shown = useView(({ app }) => {
    const tab = app?.tabs.find(({ id }) => id === app.activeTabs[project.id]);
    return app && tab && activePane(app.tabs, tab);
  });
  const [editing, setEditing] = useState(false);
  const [commanding, setCommanding] = useState(false);
  const [grouping, setGrouping] = useState(false);
  const { id, name, path, env } = project;
  const [pathStart, pathEnd] = splitPath(path);
  const switching = useView((view) => view.switching.includes(id));
  const menu = useRef<HTMLDivElement>(null);

  const remove = async () => {
    const unsaved = unsavedIn(id);
    const loss = unsaved.length > 0 ? t().project.unsaved(unsaved.join(", ")) : "";
    const agreed = await ask({
      title: t().project.removeTitle(name),
      text: t().project.removeText + loss,
      action: t().words.remove,
    });
    if (agreed) send("removeProject", id);
  };

  return (
    <li className={`project${active ? " project--active" : ""}`} data-sort-id={id} data-row="">
      <div className="project__header">
        <button
          type="button"
          className="project__select"
          title={isHost(env) ? path : `${envName(env)}: ${path}`}
          onClick={() => send("setActiveProject", id)}
          onContextMenu={(event) => {
            event.preventDefault();
            menu.current?.showPopover({ source: event.currentTarget });
          }}
        >
          <span className="project__icon">
            <ProjectIcon project={project} />
            <ProjectSign projectId={id} />
          </span>
          <span className="project__titles">
            <span className="project__name">{name}</span>
            <span className="project__path">
              <span className="project__path-start">{pathStart}</span>
              <span className="project__path-end">{pathEnd}</span>
            </span>
          </span>
          {switching && <span className="project__note">{t().project.switching}</span>}
          {!switching && shown && <TabUsage tab={shown} look="row" />}
        </button>
        <Menu label={t().project.actions(name)} icon={<Icon name="more" />} listRef={menu}>
          <MenuGroup>
            <MenuItem icon="edit" onSelect={() => setEditing(true)}>
              {t().project.looks}
            </MenuItem>
            <MenuItem icon="command" onSelect={() => setCommanding(true)}>
              {t().project.commands}
            </MenuItem>
          </MenuGroup>
          <MenuGroup>
            <GroupItems project={project} onNew={() => setGrouping(true)} />
          </MenuGroup>
          <MenuGroup>
            <MenuItem icon="archive" onSelect={() => putAside(project).catch(showError)}>
              {t().project.makeInactive}
            </MenuItem>
            <MenuItem icon="trash" onSelect={() => void remove()}>
              {t().project.remove}
            </MenuItem>
          </MenuGroup>
        </Menu>
      </div>
      {commanding && <CommandsDialog projectId={id} onClose={() => setCommanding(false)} />}
      {grouping && <GroupDialog first={[id]} onClose={() => setGrouping(false)} />}
      {editing && <ProjectDialog project={project} onClose={() => setEditing(false)} />}
    </li>
  );
}
