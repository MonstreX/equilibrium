import { isHost } from "@shared/env";
import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { type ReactNode, useEffect, useState } from "react";
import { envName } from "../accounts";
import { onLinux } from "../host";
import { bridge, showError } from "../state";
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
}

/** Where the folder of a new project can be: on this computer or in one of the WSL systems. */
function Places({ groupId, onWsl }: PlacesProps) {
  const [envs, setEnvs] = useState<EnvId[]>([]);
  useEffect(() => {
    bridge.invoke("listEnvs").then(setEnvs, showError);
  }, []);
  const distros = envs.filter((env) => !isHost(env));
  return (
    <>
      <MenuGroup title={t().project.add}>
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
    </>
  );
}

/** The part of a menu that adds a project, and the dialog it opens, which has to stand outside of the menu. */
export function useAddProject(groupId?: string): { places: ReactNode; dialog: ReactNode } {
  const [folderEnv, setFolderEnv] = useState<EnvId | null>(null);
  return {
    places: <Places groupId={groupId} onWsl={setFolderEnv} />,
    dialog: folderEnv && <FolderDialog env={folderEnv} groupId={groupId} onClose={() => setFolderEnv(null)} />,
  };
}
