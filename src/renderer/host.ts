import { bridge } from "./state";

/** The window offers only what is on the computer it runs on (ADR-0010). */
export const onLinux = (): boolean => bridge.host === "linux";
