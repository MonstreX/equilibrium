import { aboutAgent } from "@shared/agents";
import type { EnvId } from "@shared/types";
import { agentCommand } from "../../env/find";
import { host } from "../../env/host";

const PARTS = process.arch === "arm64" ? ["arm64", "aarch64"] : ["x64", "x86_64"];

export function findCodex(): string | undefined {
  const [arch, machine] = PARTS;
  const own = "@openai/codex";
  const places = [`${own}/node_modules/@openai/codex-win32-${arch}`, own].flatMap((part) =>
    ["bin", "codex"].map((folder) => `${part}/vendor/${machine}-pc-windows-msvc/${folder}/codex.exe`),
  );
  return host.findProgram("codex", places);
}

export const codexCommand = (env: EnvId): string =>
  agentCommand(env, { command: "codex", name: aboutAgent("codex").longName, find: findCodex });
