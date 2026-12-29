import { run } from "./exec";
import { TAB_VARIABLE, type TabProcesses } from "./host";
import { runningDistros } from "./run";

/** Asks every process that carries the mark to finish, then ends those that did not. */
const STOP_IN_WSL = `
find_marked() { grep -lzxF -- "$0" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3; }
pids=$(find_marked); [ -z "$pids" ] && exit 0
kill -HUP $pids 2>/dev/null; kill -TERM $pids 2>/dev/null
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 0.1; pids=$(find_marked); [ -z "$pids" ] && exit 0
done
kill -KILL $pids 2>/dev/null; exit 0`;

/** Ends every process started from a tab. A shell of the host may have started some in WSL as well. */
export async function stopTab(jobs: Pick<TabProcesses, "stop">, tabId: string): Promise<void> {
  const mark = `${TAB_VARIABLE}=${tabId}`;
  const distros = await runningDistros();
  await Promise.all(
    distros.map((distro) =>
      run("wsl.exe", ["-d", distro, "--exec", "sh", "-c", STOP_IN_WSL, mark], { timeout: 10_000 }),
    ),
  );
  await jobs.stop(tabId);
}
