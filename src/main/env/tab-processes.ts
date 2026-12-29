import { isHost } from "@shared/env";
import type { EnvId } from "@shared/types";
import { TAB_VARIABLE, type TabProcesses } from "./host";
import { runIn } from "./run";

/** The name of the program may hold spaces and brackets, so the fields are counted after its last bracket. */
const FIND_IN_WSL =
  'for pid; do grep -qzxF -- "$0" "/proc/$pid/environ" 2>/dev/null && ' +
  'echo "$pid:$(sed "s/.*) //" "/proc/$pid/stat" 2>/dev/null | cut -d" " -f20)"; done; true';

/**
 * Those of the processes that were started from the tab and still run, as `pid:start`. The time of the start is what the
 * system itself calls it: in Windows the FILETIME, in Linux the number of ticks since the start of the system.
 */
export async function processesOfTab(
  jobs: Pick<TabProcesses, "inside">,
  env: EnvId,
  tabId: string,
  pids: number[],
): Promise<string[]> {
  if (isHost(env)) return jobs.inside(tabId, pids);
  const { code, stdout, stderr } = await runIn(env, "sh", [
    "-c",
    FIND_IN_WSL,
    `${TAB_VARIABLE}=${tabId}`,
    ...pids.map(String),
  ]);
  if (code !== 0) throw new Error(`The processes in ${env} cannot be read. ${stderr}`.trim());
  return stdout.split("\n").filter(Boolean);
}
