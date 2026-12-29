import { isWindows } from "@shared/env";
import { t } from "@shared/texts";
import { run } from "../env/exec";
import { host } from "../env/host";
import { findOnPath } from "../env/on-path";
import { type Copy, type Placement, RefusedByUser } from "./contract";
import { refuseWithoutSpace } from "./space";
import { versionIn } from "./version-in";

/** What `pkexec` answers if the user has closed its question. */
const CLOSED = 126;

/** Whether the package manager of Debian has put the program there. */
export async function ownsProgram(program: string): Promise<boolean> {
  if (isWindows(host.env) || findOnPath("dpkg-query").length === 0) return false;
  return (await run("dpkg-query", ["-S", program])).code === 0;
}

/** A package needs the rights of the administrator, so the system asks for the password. */
export const debian = (takes: string, { program, data }: Copy): Placement => ({
  takes,
  prepare: async ({ size }) => {
    if (findOnPath("pkexec").length === 0) throw new Error(t().update.noPkexec);
    // For the place of the app itself the package manager looks.
    await refuseWithoutSpace([{ folder: data, bytes: size }]);
  },
  place: async (archive, version) => {
    // Without a limit: the user may be looking for the password.
    const { code, stderr } = await run("pkexec", ["apt-get", "install", "-y", archive], { timeout: 0 });
    if (code === CLOSED) throw new RefusedByUser();
    if (code !== 0) throw new Error(t().update.notInstalled(stderr.trim().split("\n").slice(-3).join("\n")));
    if ((await versionIn(program)) !== version) throw new Error(t().update.notInstalled(t().update.otherVersion));
  },
  // It is installed at once, so nothing is left to be done by the next run.
  resume: async () => false,
  clear: async () => undefined,
  finish: async (starts) => starts,
});
