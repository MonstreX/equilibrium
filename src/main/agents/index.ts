import { ownAgent, PROVIDERS, type ProviderId } from "@shared/agents";
import { t } from "@shared/texts";
import { opencode, ownModule } from "./acp";
import { claude } from "./claude";
import { codex } from "./codex";
import type { AccountsPart, AgentModule, TerminalPart } from "./module";

const MODULES = { claude, codex, opencode } satisfies Record<(typeof PROVIDERS)[number], AgentModule>;

/** Said instead of starting an agent that is not there. */
export const whyUnknown = (id: string): string => (id.startsWith("own:") ? t().agents.removed : t().agents.unknown(id));

/** Fails for an agent the user has removed or one of another version of the app, whose tabs and accounts stay in the state. */
export function moduleOf(id: ProviderId): AgentModule {
  const own = ownAgent(id);
  if (own) return ownModule(own);
  if (!Object.hasOwn(MODULES, id)) throw new Error(whyUnknown(id));
  return MODULES[id as keyof typeof MODULES];
}

export function accountsOf(id: ProviderId): AccountsPart {
  const { accounts, chat } = moduleOf(id);
  if (!accounts) throw new Error(t().agents.noAccounts(chat.name));
  return accounts;
}

/** The agent whose terminals have this part, with the part. */
export function agentWith<K extends "records" | "findShown">(
  name: K,
): { id: ProviderId; part: Required<TerminalPart>[K] } {
  for (const id of PROVIDERS) {
    const terminal: TerminalPart = MODULES[id].terminal;
    const part = terminal[name];
    if (part) return { id, part: part as Required<TerminalPart>[K] };
  }
  throw new Error(`No agent has ${name}.`);
}

export const statusTellers = () => PROVIDERS.flatMap((id) => (MODULES[id].terminal as TerminalPart).teller ?? []);
