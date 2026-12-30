import type { AgentDescription } from "./description";

/** An agent that speaks the Agent Client Protocol. Its models, modes and commands it tells itself, once it runs. */
export const describeAcp = (name: string, own: Partial<AgentDescription> = {}): AgentDescription => ({
  ...{ name, longName: name, modes: [], followsSettings: false, takesDuringWork: false, sideCommands: [] },
  ...{ shares: "everything", takesNumber: false, browserByOption: false },
  ...{ keeps: ["remove"], resumesInTerminal: false },
  ...own,
});

/** The free one: it works without a login. */
export const opencode = describeAcp("OpenCode", {
  resumesInTerminal: true,
  installPage: "https://opencode.ai/docs/",
});
