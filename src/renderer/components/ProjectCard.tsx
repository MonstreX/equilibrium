import { isHost, isServer, serverOf } from "@shared/env";
import { activePane } from "@shared/panes";
import { t } from "@shared/texts";
import type { Project, Tab } from "@shared/types";
import { useRef, useState } from "react";
import { envName } from "../accounts";
import { showProject } from "../active";
import { unsavedIn } from "../files/edits";
import { Icon } from "../icons/Icon";
import { putAside } from "../inactive";
import { isResting, isUnheard, useGoneServer, usePlace } from "../machines";
import { splitPath } from "../paths";
import { ask, send, showError, useView } from "../state";
import { AgentSign } from "./AgentSign";
import { CommandsDialog } from "./CommandsDialog";
import { GroupDialog } from "./GroupDialog";
import { GroupItems } from "./GroupItems";
import { LimitSign } from "./LimitSign";
import { Menu, MenuGroup, MenuItem } from "./Menu";
import { ProjectDialog } from "./ProjectDialog";
import { ProjectIcon } from "./ProjectIcon";
import { ProjectSign } from "./ProjectSign";
import { TabUsage } from "./UsageView";

interface Props {
  project: Project;
  active: boolean;
}

interface PlaceProps {
  project: Project;
  shown: Tab | null | undefined;
  isGone: boolean;
}

/** The folder, and before it the agent of the active tab and the server the folder is on. */
function Place({ project: { env, path }, shown, isGone }: PlaceProps) {
  const [start, end] = splitPath(path);
  return (
    <span className="project__place">
      {shown && <AgentSign tab={shown} />}
      {isServer(env) && (
        <span className="project__machine" title={isGone ? t().servers.gone : undefined}>
          <Icon name="server" />
          <span className="project__machine-name">{envName(env)}</span>
        </span>
      )}
      <span className="project__path">
        <span className="project__path-start">{start}</span>
        <span className="project__path-end">{end}</span>
      </span>
    </span>
  );
}

/** The server of the project, which the user connects and leaves alone as they need it. */
function ServerItems({ machineId }: { machineId: string }) {
  const { stage } = usePlace(machineId);
  const words = t().servers;
  return (
    <MenuGroup>
      {(isResting(stage) || stage === "waiting") && (
        <MenuItem icon="play" onSelect={() => send("connectMachine", machineId)}>
          {isResting(stage) ? words.connectServer : words.connectNow}
        </MenuItem>
      )}
      {!isResting(stage) && (
        <MenuItem icon="pause" onSelect={() => send("disconnectMachine", machineId)}>
          {stage === "online" ? words.disconnectServer : words.stopTrying}
        </MenuItem>
      )}
    </MenuGroup>
  );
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
  const server = serverOf(env);
  const gone = useGoneServer(project);
  const switching = useView((view) => view.switching.includes(id));
  const menu = useRef<HTMLDivElement>(null);

  const remove = async () => {
    const unsaved = unsavedIn(id);
    const loss = unsaved.length > 0 ? t().project.unsaved(unsaved.join(", ")) : "";
    const agreed = await ask({
      title: t().project.removeTitle(name),
      text: (isUnheard(project) ? t().servers.removeLater : t().project.removeText) + loss,
      action: t().words.remove,
    });
    if (agreed) send("removeProject", id);
  };

  return (
    <li
      className={`project${active ? " project--active" : ""}${gone ? " project--gone" : ""}`}
      data-sort-id={id}
      data-row=""
    >
      <div className="project__header">
        <button
          type="button"
          className="project__select"
          title={isHost(env) ? path : `${envName(env)}: ${path}`}
          onClick={() => showProject(id)}
          onContextMenu={(event) => {
            event.preventDefault();
            menu.current?.showPopover({ source: event.currentTarget });
          }}
        >
          <span className="project__icon">
            <ProjectIcon project={project} />
            <ProjectSign projectId={id} />
            <LimitSign projectId={id} />
          </span>
          <span className="project__titles">
            <span className="project__name">{name}</span>
            <Place project={project} shown={shown} isGone={gone !== undefined} />
          </span>
          {switching && <span className="project__note">{t().project.switching}</span>}
          {!switching && shown && <TabUsage tab={shown} look="row" />}
        </button>
        <Menu label={t().project.actions(name)} icon={<Icon name="more" />} listRef={menu}>
          {server !== null && <ServerItems machineId={server} />}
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
