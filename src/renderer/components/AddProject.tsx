import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type ReactNode, useState } from "react";
import { envName } from "../accounts";
import { useEnvs } from "../envs";
import { onLinux } from "../host";
import { bridge, send, showError } from "../state";
import { CreateDialog } from "./CreateDialog";
import { FolderDialog } from "./FolderDialog";
import { MenuGroup, MenuItem } from "./Menu";

/** On this computer, whose own window for folders is shown. */
async function addHostFolder(groupId: string | undefined): Promise<void> {
  const path = await bridge.invoke("pickFolder");
  if (path) await bridge.invoke("addProject", { env: bridge.host, path, groupId });
}

interface PlacesProps {
  groupId?: string;
  onWsl(env: EnvId): void;
  onCreate(): void;
}

/** Where the folder of a project can be, on this computer or in one of the WSL systems, or a new folder. */
function Places({ groupId, onWsl, onCreate }: PlacesProps) {
  const distros = useEnvs().filter((env) => !isHost(env));
  return (
    <>
      <MenuGroup title={t().project.ready}>
        <MenuItem icon={onLinux() ? "linux" : "windows"} onSelect={() => addHostFolder(groupId).catch(showError)}>
          {envName(bridge.host)}
        </MenuItem>
      </MenuGroup>
      {distros.length > 0 && (
        <MenuGroup title="WSL">
          {distros.map((env) => (
            <MenuItem key={env} icon="linux" onSelect={() => onWsl(env)}>
              {envName(env)}
            </MenuItem>
          ))}
        </MenuGroup>
      )}
      <MenuGroup>
        <MenuItem icon="plus" onSelect={onCreate}>
          {t().newProject.add}
        </MenuItem>
      </MenuGroup>
    </>
  );
}

/** The part of a menu that adds a project, and the dialog it opens, which has to stand outside of the menu. */
export function useAddProject(groupId?: string): { places: ReactNode; dialog: ReactNode } {
  const [folderEnv, setFolderEnv] = useState<EnvId | null>(null);
  const [creating, setCreating] = useState(false);
  return {
    places: <Places groupId={groupId} onWsl={setFolderEnv} onCreate={() => setCreating(true)} />,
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
        {creating && <CreateDialog groupId={groupId} onClose={() => setCreating(false)} />}
      </>
    ),
  };
}
