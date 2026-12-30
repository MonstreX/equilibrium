import { shareFolder } from "../../accounts/links";
import { isThere, versionOf } from "../../env/find";
import { conversationsKey, realPath } from "../../env/folders";
import { joinEnv } from "../../env/paths";
import type { AgentModule } from "../module";
import { claude as chat } from "./chat";
import { mainProfile } from "./folders";
import { openConversations } from "./open";
import { claudeCommand, findClaude } from "./program";
import { statusLine } from "./status-line";
import { readStatus, readUsage } from "./usage";

export const claude: AgentModule = {
  isInstalled: (env) => isThere(env, "claude", findClaude),
  version: (env) => versionOf(env, { command: claudeCommand(env), args: [] }),
  chat,
  terminal: {
    login: "claude auth login",
    start: (_env, sessionId) => sessionId && `claude --session-id ${sessionId}`,
    resume: (sessionId) => `claude --resume ${sessionId}`,
    has: async ({ env, cwd, sessionId }, profile) => {
      const folder = profile ?? (await mainProfile(env));
      const key = await conversationsKey(env, cwd);
      return (await realPath(env, joinEnv(env, folder, "projects", key, `${sessionId}.jsonl`))) !== null;
    },
    records: openConversations,
    teller: statusLine,
  },
  accounts: {
    main: mainProfile,
    status: readStatus,
    limits: readUsage,
    // The memory of the project is in the same folder.
    share: async ({ projectPath, ...share }) =>
      shareFolder({ ...share, folder: ["projects", await conversationsKey(share.env, projectPath)] }),
  },
};
