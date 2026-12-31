import { shareFolder } from "../../accounts/links";
import { isThere, versionOf } from "../../env/find";
import type { AgentModule } from "../module";
import { codex as chat } from "./chat";
import { codexCommand, findCodex } from "./program";
import { codexMain, findThread, hasThread } from "./server";
import { readCodexStatus, readCodexUsage } from "./usage";

export const codex: AgentModule = {
  isInstalled: (env) => isThere(env, "codex", findCodex),
  // Even for this it writes into the folder of its profile, so that is always named.
  version: async (env) =>
    versionOf(env, { command: codexCommand(env), args: [] }, { CODEX_HOME: await codexMain(env) }),
  chat,
  terminal: {
    login: "codex login",
    loginAway: "codex login --device-auth",
    // It gives a new conversation its number itself, see `AgentWatch.shown`.
    start: () => "codex",
    resume: (sessionId) => `codex resume ${sessionId}`,
    // If the question fails, Codex itself tells in the terminal what is wrong.
    has: ({ env, sessionId }, profile) => hasThread(env, profile, sessionId).catch(() => true),
    findShown: findThread,
  },
  accounts: {
    main: codexMain,
    status: readCodexStatus,
    limits: readCodexUsage,
    // Codex keeps the conversations of all projects together, by date, so two profiles share all of them.
    share: ({ projectPath: _project, ...share }) => shareFolder({ ...share, folder: ["sessions"] }),
  },
};
