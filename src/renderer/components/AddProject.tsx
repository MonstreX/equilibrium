import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type ReactNode, useRef, useState } from "react";
import { envName } from "../accounts";
import { useEnvs } from "../envs";
import { onLinux } from "../host";
import { connectServer, envOfServer, useOnlineServers } from "../machines";
import { bridge, send, showError, useSettings } from "../state";
import { CreateDialog } from "./CreateDialog";
import { FolderDialog } from "./FolderDialog";
import { MenuGroup, MenuItem } from "./Menu";
import { AddServer, WaitForServer } from "./ServerDialogs";

/** On this computer, whose own window for folders is shown. */
async function addHostFolder(groupId: string | undefined): Promise<void> {
  const path = await bridge.invoke("pickFolder");
  if (path) await bridge.invoke("addProject", { env: bridge.host, path, groupId });
}

interface PlacesProps {
  groupId?: string;
  onFolder(env: EnvId): void;
  onCreate(): void;
  onServer(id: string): void;
  onAddServer(): void;
}

/** The servers of the user; a click on one that is not connected connects it first. */
function Servers({ onFolder, onServer, onAddServer }: Pick<PlacesProps, "onFolder" | "onServer" | "onAddServer">) {
  const { machines } = useSettings();
  const online = useOnlineServers();
  return (
    <MenuGroup title={t().servers.list}>
      {machines.map((machine) => {
        const { id, name } = machine;
        const isOnline = online.includes(machine);
        return (
          <MenuItem
            key={id}
            icon="server"
            note={isOnline ? undefined : t().servers.stages.off}
            onSelect={() => (isOnline ? onFolder(envOfServer(id)) : onServer(id))}
          >
            {name}
          </MenuItem>
        );
      })}
      <MenuItem icon="plus" onSelect={onAddServer}>
        {t().servers.add}
      </MenuItem>
    </MenuGroup>
  );
}

/** A new folder, or where that of a project can be: on this computer, in one of the WSL systems or on a server. */
function Places({ groupId, onFolder, onCreate, ...servers }: PlacesProps) {
  const distros = useEnvs().filter((env) => !isHost(env));
  return (
    <>
      <MenuGroup>
        <MenuItem icon="plus" onSelect={onCreate}>
          {t().newProject.add}
        </MenuItem>
      </MenuGroup>
      <MenuGroup title={t().project.ready}>
        <MenuItem icon={onLinux() ? "linux" : "windows"} onSelect={() => addHostFolder(groupId).catch(showError)}>
          {envName(bridge.host)}
        </MenuItem>
      </MenuGroup>
      {distros.length > 0 && (
        <MenuGroup title="WSL">
          {distros.map((env) => (
            <MenuItem key={env} icon="linux" onSelect={() => onFolder(env)}>
              {envName(env)}
            </MenuItem>
          ))}
        </MenuGroup>
      )}
      <Servers {...servers} onFolder={onFolder} />
    </>
  );
}

/** Connects a server of the list, and then goes on to its folders if the user still waits for them. */
function useWaiting(onReady: (env: EnvId) => void): { start(id: string): void; dialog: ReactNode } {
  const [waited, setWaited] = useState<string | null>(null);
  const [isWanted, setWanted] = useState(false);
  const current = useRef<string | null>(null);
  const wait = (id: string | null) => {
    current.current = id;
    setWaited(id);
  };
  const start = (id: string) => {
    wait(id);
    setWanted(true);
    connectServer(id)
      .then((isOnline) => {
        if (!isOnline || current.current !== id) return;
        wait(null);
        onReady(envOfServer(id));
      }, showError)
      .finally(() => current.current === id && setWanted(false));
  };
  const dialog = waited && (
    <WaitForServer id={waited} isWanted={isWanted} onAgain={() => start(waited)} onClose={() => wait(null)} />
  );
  return { start, dialog };
}

/** The part of a menu that adds a project, and the dialog it opens, which has to stand outside of the menu. */
export function useAddProject(groupId?: string): { places: ReactNode; dialog: ReactNode } {
  const [folderEnv, setFolderEnv] = useState<EnvId | null>(null);
  const [opened, setOpened] = useState<"create" | "server" | null>(null);
  const waiting = useWaiting(setFolderEnv);
  const close = () => setOpened(null);
  return {
    places: (
      <Places
        groupId={groupId}
        onFolder={setFolderEnv}
        onCreate={() => setOpened("create")}
        onServer={waiting.start}
        onAddServer={() => setOpened("server")}
      />
    ),
    dialog: (
      <>
        {folderEnv && (
          <FolderDialog
            env={folderEnv}
            action={t().folder.add}
            onChoose={(path) => send("addProject", { env: folderEnv, path, groupId })}
            onClose={() => setFolderEnv(null)}
          />
        )}
        {opened === "create" && <CreateDialog groupId={groupId} onClose={close} />}
        {opened === "server" && (
          <AddServer
            onReady={(env) => {
              close();
              setFolderEnv(env);
            }}
            onClose={close}
          />
        )}
        {waiting.dialog}
      </>
    ),
  };
}
