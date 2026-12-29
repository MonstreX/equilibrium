import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isWindows } from "@shared/env";
import { host } from "../env/host";
import { ABOUT } from "../env/installation";
import type { Copy, Placement } from "./contract";
import { debian, ownsProgram } from "./debian";
import { folder } from "./folder";

/** How this copy of the app is updated; `null` for one that has been started from the sources. */
export async function placementOf(copy: Copy): Promise<Placement | null> {
  if (!existsSync(join(dirname(copy.program), ABOUT))) return null;
  const system = `${isWindows(host.env) ? "windows" : "linux"}-${process.arch}`;
  if (await ownsProgram(copy.program)) return debian(`${system}-deb`, copy);
  return folder(system, copy);
}
