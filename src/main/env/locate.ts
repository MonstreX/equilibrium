import type { EnvId } from "@shared/types";
import { host } from "./host";
import { windowsToWsl } from "./paths";

/** A folder picked in Windows may lie inside a distro; then the project belongs to that distro. */
export function locate(path: string): { env: EnvId; path: string } {
  const unc = path.match(/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)/i);
  return unc ? { env: `wsl:${unc[1]}`, path: windowsToWsl(path) } : { env: host.env, path };
}
