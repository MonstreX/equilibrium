import { join } from "node:path";
import { app } from "electron";

/** Files that are not a part of the code: scripts for the shells, icons. */
export const resourceOf = (...path: string[]): string => join(app.getAppPath(), "resources", ...path);
