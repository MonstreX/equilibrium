import type { SavedSession } from "@shared/api";
import { isServer } from "@shared/env";
import { perLanguage, t } from "@shared/texts";
import type { AppState, Project } from "@shared/types";
import { chosenWay } from "../choices";
import { Icon, type IconName } from "../icons/Icon";
import { useLastSessions } from "../last-sessions";
import { openSession } from "../sessions";
import { send, showError, useView } from "../state";
import { Menu, MenuGroup, MenuItem } from "./Menu";
import { ProviderIcon } from "./ProviderIcon";

const dayAndTime = perLanguage(
  (language) => new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }),
);

function goOn(app: AppState, project: Project, one: SavedSession): void {
  const { worker, view } = chosenWay(app, one, project, {}, {});
  openSession(one, {}, { accountId: worker.account?.id, view }).catch(showError);
}

function LastSessions({ app, project }: Props) {
  const sessions = useLastSessions(app, project);
  if (sessions.length === 0) return null;
  return (
    <section className="empty-project__last" aria-label={t().emptyProject.last}>
      <h2 className="menu__title">{t().emptyProject.last}</h2>
      <ul>
        {sessions.map((one) => (
          <li key={`${one.provider} ${one.sessionId} ${one.place}`}>
            <button type="button" className="menu__item menu__action" onClick={() => goOn(app, project, one)}>
              <ProviderIcon provider={one.provider} />
              <span className="empty-project__name">{one.title || t().agents.untitled}</span>
              <span className="menu__note">{one.updatedAt > 0 && dayAndTime().format(one.updatedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="button"
        onClick={() => useView.setState({ session: { page: "continue", projectId: project.id } })}
      >
        {t().emptyProject.all}
      </button>
    </section>
  );
}

interface Props {
  app: AppState;
  project: Project;
}

const CommandsLabel = () => (
  <>
    <Icon name="play" />
    {t().newTab.commands}
  </>
);

/** A project without tabs offers what the menu "+" has, and its last conversations. */
export function EmptyProject({ app, project }: Props) {
  const { id, commands, env } = project;
  // Agents and the browser do not work on a server yet (ADR-0015).
  const isAway = isServer(env);
  const { session, terminal, openFile } = t().newTab;
  const entries: { icon: IconName; text: string; onClick(): void }[] = [
    { icon: "chat", text: session, onClick: () => useView.setState({ session: { page: "new", projectId: id } }) },
    { icon: "terminal", text: terminal, onClick: () => send("openTerminal", id, {}) },
    { icon: "globe", text: t().browser.name, onClick: () => send("openBrowser", id) },
    { icon: "file", text: openFile, onClick: () => useView.setState({ findFile: id }) },
  ];
  return (
    <div className="empty-project">
      <div className="empty-project__entries">
        {entries
          .filter(({ icon }) => !isAway || (icon !== "chat" && icon !== "globe"))
          .map(({ icon, text, onClick }) => (
            <button key={icon} type="button" className="button empty-project__entry" onClick={onClick}>
              <Icon name={icon} />
              {text}
            </button>
          ))}
        {commands.length > 0 && (
          <Menu label={t().newTab.commands} className="button empty-project__entry" icon={<CommandsLabel />}>
            <MenuGroup>
              {commands.map((command) => (
                <MenuItem key={command.id} icon="play" onSelect={() => send("openCommand", id, command.id)}>
                  {command.name}
                </MenuItem>
              ))}
            </MenuGroup>
          </Menu>
        )}
      </div>
      {!isAway && <LastSessions app={app} project={project} />}
    </div>
  );
}
