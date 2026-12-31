import type { AgentDescription } from "./description";

export const codex: AgentDescription = {
  name: "Codex",
  longName: "Codex",
  installPage: "https://developers.openai.com/codex/cli",
  modes: ["default", "readOnly", "workspaceWrite", "bypassPermissions"],
  followsSettings: true,
  formerMode: "codexMode",
  takesDuringWork: true,
  sideCommands: ["btw", "side"],
  loginPort: 1455,
  profile: {
    folder: ".codex",
    login: "auth.json",
    rules: "AGENTS.md",
    canInclude: false,
    isAlwaysNamed: true,
  },
  shares: "everything",
  takesNumber: false,
  keeps: ["rename", "archive", "remove"],
  resumesInTerminal: true,
  browserByOption: true,
};
