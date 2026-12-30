import { offeredShells, shellEnv } from "@shared/accounts";
import { aboutAgent, agentsOn } from "@shared/agents";
import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { Project, ShellInfo } from "@shared/types";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "../icons/Icon";
import { bridge, type SessionPage, send, showError, useView } from "../state";
import { Menu, MenuGroup, MenuItem, SubMenu } from "./Menu";
import { OpenUnder } from "./OpenUnder";
import { ProviderIcon } from "./ProviderIcon";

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

/** Systems other than that of the project. Several of them would fill the menu, so they stand in one beside it. */
function OtherShells({ title, shells, onOpen }: { title: string; shells: ShellInfo[]; onOpen(shell: string): void }) {
  const items = shells.map(({ id, name }) => (
    <MenuItem key={id} icon={shellIcon(id)} onSelect={() => onOpen(id)}>
      {name}
    </MenuItem>
  ));
  if (shells.length < 2) return items;
  return (
    <SubMenu icon={title === "WSL" ? "linux" : "windows"} text={title}>
      <MenuGroup>{items}</MenuGroup>
    </SubMenu>
  );
}

/** First what kind of tab, then what runs in it, and beside it under which account. */
function NewTabItems({ project }: { project: Project }) {
  const app = useView((view) => view.app);
  const [found, setShells] = useState<ShellInfo[]>([]);
  useEffect(() => {
    bridge.invoke("listShells").then(setShells, showError);
  }, []);
  if (!app) return null;
  const { id } = project;
  const agents = agentsOn(app.settings);
  const shells = offeredShells(found, project);
  const other = shells.filter((shell) => shellEnv(shell.id) !== project.env);
  const openShell = (shell: string, accountId?: string) => send("openTerminal", id, { shell, accountId });
  const openSessionWindow = (page: SessionPage) => useView.setState({ session: { page, projectId: id } });
  const place = { app, project };
  return (
    <>
      <MenuGroup>
        <MenuItem icon="chat" onSelect={() => openSessionWindow("new")}>
          {t().newTab.session}
        </MenuItem>
      </MenuGroup>
      <MenuGroup title={t().newTab.chats}>
        {agents.map((provider) => (
          <OpenUnder
            {...place}
            key={provider}
            icon={<ProviderIcon provider={provider} />}
            text={aboutAgent(provider).longName}
            label={t().agents.chatWith(aboutAgent(provider).name)}
            providers={[provider]}
            onOpen={(account) => send("openChat", id, { provider, accountId: account?.id })}
          />
        ))}
        <MenuItem icon="clock" onSelect={() => openSessionWindow("continue")}>
          {t().newTab.past}
        </MenuItem>
      </MenuGroup>
      <MenuGroup title={t().newTab.terminals}>
        {agents.map((provider) => (
          <OpenUnder
            {...place}
            key={provider}
            icon={<ProviderIcon provider={provider} />}
            text={aboutAgent(provider).longName}
            label={t().newTab.inTerminal(aboutAgent(provider).name)}
            providers={[provider]}
            onOpen={(account) => send("openTerminal", id, { agent: provider, accountId: account?.id })}
          />
        ))}
      </MenuGroup>
      <MenuGroup>
        {shells
          .filter((shell) => !other.includes(shell))
          .map((shell) => (
            <OpenUnder
              {...place}
              key={shell.id}
              icon={shellIcon(shell.id)}
              text={shell.name}
              providers={agents}
              isFree
              onOpen={(account) => openShell(shell.id, account?.id)}
            />
          ))}
        <OtherShells title="Windows" shells={other.filter(({ env }) => isHost(env))} onOpen={openShell} />
        <OtherShells title="WSL" shells={other.filter(({ env }) => !isHost(env))} onOpen={openShell} />
      </MenuGroup>
      <MenuGroup>
        <MenuItem icon="globe" onSelect={() => send("openBrowser", id)}>
          {t().browser.name}
        </MenuItem>
      </MenuGroup>
      {project.commands.length > 0 && (
        <MenuGroup title={t().newTab.commands}>
          {project.commands.map((command) => (
            <MenuItem key={command.id} icon="play" onSelect={() => send("openCommand", id, command.id)}>
              {command.name}
            </MenuItem>
          ))}
        </MenuGroup>
      )}
    </>
  );
}
