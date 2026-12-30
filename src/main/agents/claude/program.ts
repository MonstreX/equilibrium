import { aboutAgent } from "@shared/agents";
import type { EnvId } from "@shared/types";
import { agentCommand } from "../../env/find";
import { host } from "../../env/host";

export const findClaude = () => host.findProgram("claude", ["@anthropic-ai/claude-code/bin/claude.exe"]);

export const claudeCommand = (env: EnvId): string =>
  agentCommand(env, { command: "claude", name: aboutAgent("claude").longName, find: findClaude });
