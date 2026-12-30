import { aboutAgent, type OwnAgent } from "@shared/agents";
import { isWindows } from "@shared/env";
import { powershellQuote } from "@shared/quote";
import type { EnvId } from "@shared/types";
import { isThere, programStart, versionOf } from "../../env/find";
import { host, type ProgramStart } from "../../env/host";
import type { AgentModule, TerminalPart } from "../module";
import { AcpAgent } from "./chat";
import type { AcpProgram } from "./server";
import { acpSessions, loadAcp } from "./sessions";

/** An agent without anything of its own: the protocol gives the chat, and accounts are not in it. */
function acpModule(program: AcpProgram, isInstalled: AgentModule["isInstalled"], terminal: TerminalPart): AgentModule {
  return {
    isInstalled,
    terminal,
    chat: {
      name: program.name,
      modes: [],
      givesNumber: true,
      start: (start, events) => new AcpAgent(program, start, events),
      sessions: acpSessions(program),
      load: (env, path, sessionId) => loadAcp(program, env, path, sessionId),
    },
  };
}

const OPENCODE = aboutAgent("opencode").name;

const findOpencode = () =>
  host.findProgram("opencode", ["@opencode/cli/bin/opencode.exe", "opencode-ai/bin/opencode.exe"]);

const opencodeModule = acpModule(
  {
    ...{ id: "opencode", name: OPENCODE },
    command: (env) => programStart(env, OPENCODE, ["opencode", "acp"], findOpencode),
  },
  (env) => isThere(env, "opencode", () => findOpencode() ?? host.startOf(["opencode"])),
  {
    login: "opencode auth login",
    start: () => "opencode",
    resume: (sessionId) => `opencode --session ${sessionId}`,
    // If the conversation is gone, OpenCode itself says so in the terminal.
    has: async () => true,
  },
);

export const opencode: AgentModule = {
  ...opencodeModule,
  version: async (env) => versionOf(env, programStart(env, OPENCODE, ["opencode"], findOpencode)),
};

/** Quotes may also begin inside of a word, as in `--config="C:/my dir/a.json"`. */
const WORD = /(?:[^\s"]|"[^"]*(?:"|$))+/g;

/** The words of a command as the user writes it: quotes keep spaces together. */
export const wordsOf = (command: string): string[] =>
  (command.match(WORD) ?? []).map((word) => word.replaceAll('"', ""));

export function ownModule({ id, name, command, inTerminal }: OwnAgent): AgentModule {
  const start = (env: EnvId): ProgramStart => programStart(env, name, wordsOf(command));
  const [first = ""] = command.match(WORD) ?? [];
  const terminal = inTerminal || first;
  // PowerShell only prints a path in quotes.
  const inPowershell = terminal.replace(/^"([^"]*)"/, (_all, path: string) => `& ${powershellQuote(path)}`);
  return acpModule(
    { id, name, command: start },
    (env) => isThere(env, wordsOf(command)[0] ?? "", () => host.startOf(wordsOf(command))),
    {
      ...{ login: terminal, resume: () => terminal, has: async () => false },
      start: (env) => (isWindows(env) ? inPowershell : terminal),
    },
  );
}
