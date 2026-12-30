import type { Host } from "./host-contract";
import { linux } from "./linux";
import { windows } from "./windows";

export type { Holder, Host, Launch, ProgramStart, TabProcesses } from "./host-contract";

export { TAB_VARIABLE } from "./host-contract";

/** The computer the app runs on. */
export const host: Host = process.platform === "win32" ? windows : linux;
