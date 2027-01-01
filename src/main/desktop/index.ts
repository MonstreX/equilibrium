import type { Desktop } from "./contract";
import { linux } from "./linux";
import { windows } from "./windows";

export type { Badge, Desktop, EndEvents, StartColors } from "./contract";

/** The desktop the window is shown on. */
export const desktop: Desktop = process.platform === "win32" ? windows : linux;
