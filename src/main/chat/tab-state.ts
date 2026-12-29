import type { ChatInfo, TabState } from "@shared/types";

const TAB_STATES: Record<ChatInfo["status"], TabState> = {
  starting: "idle",
  idle: "idle",
  working: "working",
  attention: "attention",
  closed: "exited",
  error: "error",
};

/** After its answer the agent may still have work in the background, for example a server that never ends. */
export const tabStateOf = ({ status, background }: ChatInfo): TabState =>
  status === "idle" && background?.length ? "background" : TAB_STATES[status];
