import type { AgentDescription } from "./description";

export const claude: AgentDescription = {
  name: "Claude",
  longName: "Claude Code",
  installPage: "https://code.claude.com/docs/en/setup",
  modes: ["default", "acceptEdits", "plan", "auto", "bypassPermissions"],
  followsSettings: false,
  formerMode: "claudeMode",
  takesDuringWork: true,
  sideCommands: ["btw"],
  profile: {
    folder: ".claude",
    login: ".credentials.json",
    rules: "CLAUDE.md",
    canInclude: true,
    isAlwaysNamed: false,
  },
  shares: "project",
  takesNumber: true,
  keeps: ["rename", "archive", "remove"],
  resumesInTerminal: true,
  browserByOption: false,
};
