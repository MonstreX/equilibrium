import { offeredShells, shellEnv } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import { isHost, isServer, usualShell } from "@shared/env";
import { t } from "@shared/texts";
import type { AppState, Project, ShellInfo } from "@shared/types";
import { useEffect, useState } from "react";
import { needsSign } from "../choices";
import { Icon, type IconName } from "../icons/Icon";
import { type RecentItem, recentOf } from "../recent";
import { openNew } from "../sessions";
import { bridge, send, showError, useView } from "../state";
import { AccountSign } from "./AccountSign";
import { Menu, MenuGroup, MenuItem, SubMenu } from "./Menu";
import { ProviderIcon } from "./ProviderIcon";

type SessionItem = Extract<RecentItem, { kind: "session" }>;

export function NewTabMenu({ project }: { project: Project }) {
  return (
    <Menu label={t().newTab.title} icon={<Icon name="plus" />}>
      <NewTabItems project={project} />
    </Menu>
  );
}

const SHELL_ICONS: Record<string, IconName | undefined> = {
  powershell: "powershell",
  pwsh: "powershell",
  cmd: "command",
  gitbash: "branch",
};

const shellIcon = (shell: string): IconName => SHELL_ICONS[shell] ?? "linux";

function SessionEntry({ project, worker, view }: { project: Project } & Pick<SessionItem, "worker" | "view">) {
  const { provider, account } = worker;
  const words = [aboutAgent(provider).longName, account?.name].filter(Boolean).join(", ");
  const way = t().session.views[view].toLowerCase();
  const isSigned = useView(({ app }) => app && account && needsSign(app, account));
  return (
    <MenuItem
      icon={<ProviderIcon provider={provider} />}
      label={`${words}, ${way}`}
      note={way}
      onSelect={() => void openNew(project, { ...worker, view }).catch(showError)}
    >
      {isSigned && account && <AccountSign account={account} />}
      {words}
    </MenuItem>
  );
}

/** The same thing as before with one click. */
function RecentEntry({ project, item }: { project: Project; item: RecentItem }) {
  const { id } = project;
  if (item.kind === "shell") {
    const { id: shell, name } = item.shell;
    return (
      <MenuItem icon={shellIcon(shell)} onSelect={() => send("openTerminal", id, { shell })}>
        {name}
      </MenuItem>
    );
  }
  if (item.kind === "command") {
    const { id: commandId, name } = item.command;
    return (
      <MenuItem icon="play" onSelect={() => send("openCommand", id, commandId)}>
        {name}
      </MenuItem>
    );
  }
  return <SessionEntry project={project} worker={item.worker} view={item.view} />;
}

const keyOf = (item: RecentItem): string => {
  if (item.kind === "shell") return item.shell.id;
  if (item.kind === "command") return item.command.id;
  return `${item.worker.provider} ${item.worker.account?.id} ${item.view}`;
};

function Recent({ app, project, shells }: { app: AppState; project: Project; shells: ShellInfo[] }) {
  const items = recentOf(app, project, shells);
  if (items.length === 0) return null;
  return (
    <MenuGroup title={t().newTab.recent}>
      {items.map((item) => (
        <RecentEntry key={keyOf(item)} project={project} item={item} />
      ))}
    </MenuGroup>
  );
}

/** A click opens the usual shell of the project; the others stand beside it. */
function TerminalEntry({ project, shells }: { project: Project; shells: ShellInfo[] }) {
  const text = t().newTab.terminal;
  const open = (shell?: string) => send("openTerminal", project.id, { shell });
  const usual = shells.find(({ id }) => id === usualShell(project.env));
  const others = shells.filter((shell) => shell !== usual);
  if (others.length === 0) {
    return (
      <MenuItem icon="terminal" label={text} note={usual?.name} onSelect={() => open()}>
        {text}
      </MenuItem>
    );
  }
  const isOwn = ({ id }: ShellInfo) => shellEnv(id) === project.env;
  const groups = [
    { title: undefined, own: [...(usual ? [usual] : []), ...others.filter(isOwn)] },
    { title: "Windows", own: others.filter((shell) => !isOwn(shell) && isHost(shell.env)) },
    { title: "WSL", own: others.filter((shell) => !isOwn(shell) && !isHost(shell.env)) },
  ].filter(({ own }) => own.length > 0);
  return (
    <SubMenu icon="terminal" text={text} label={text} note={usual?.name} onSelect={() => open()}>
      {groups.map(({ title, own }) => (
        <MenuGroup key={title ?? ""} title={title}>
          {own.map(({ id, name }) => (
            <MenuItem key={id} icon={shellIcon(id)} onSelect={() => open(id)}>
              {name}
            </MenuItem>
          ))}
        </MenuGroup>
      ))}
    </SubMenu>
  );
}

/** The shells as they were at the last look, so that the menu does not change under the pointer. */
let lastShells: ShellInfo[] | undefined;

function useShells(): ShellInfo[] | undefined {
  const [found, setFound] = useState(lastShells);
  useEffect(() => {
    const show = (shells: ShellInfo[]) => {
      lastShells = shells;
      setFound(shells);
    };
    bridge.invoke("listShells").then(show, (error) => {
      setFound((before) => before ?? []);
      showError(error);
    });
  }, []);
  return found;
}

/** What was opened last, then everything there is. Who works in a session is chosen in its window and nowhere else. */
function NewTabItems({ project }: { project: Project }) {
  const app = useView((view) => view.app);
  const found = useShells();
  if (!app) return null;
  const { id, commands, env } = project;
  const shells = offeredShells(found ?? [], project);
  // Agents and the browser do not work on a server yet (ADR-0015).
  const isAway = isServer(env);
  return (
    <>
      {/* A shell of which nothing is known yet would come into the rows later. */}
      {found && <Recent {...{ app, project, shells }} />}
      <MenuGroup>
        {!isAway && (
          <MenuItem icon="chat" onSelect={() => useView.setState({ session: { page: "new", projectId: id } })}>
            {t().newTab.session}
          </MenuItem>
        )}
        <TerminalEntry project={project} shells={shells} />
        {!isAway && (
          <MenuItem icon="globe" onSelect={() => send("openBrowser", id)}>
            {t().browser.name}
          </MenuItem>
        )}
        <MenuItem icon="file" onSelect={() => useView.setState({ findFile: id })}>
          {t().newTab.openFile}
        </MenuItem>
        {commands.length > 0 && (
          <SubMenu icon="play" text={t().newTab.commands}>
            <MenuGroup>
              {commands.map((command) => (
                <MenuItem key={command.id} icon="play" onSelect={() => send("openCommand", id, command.id)}>
                  {command.name}
                </MenuItem>
              ))}
            </MenuGroup>
          </SubMenu>
        )}
      </MenuGroup>
    </>
  );
}
