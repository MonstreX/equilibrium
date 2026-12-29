import { describeAcp, opencode } from "./acp";
import { claude } from "./claude";
import { codex } from "./codex";
import type { AgentDescription, AgentProfile } from "./description";

const AGENTS: Record<BuiltInId, AgentDescription> = { claude, codex, opencode };

/** The agents the app itself knows. */
export const PROVIDERS = ["claude", "codex", "opencode"] as const;

type BuiltInId = (typeof PROVIDERS)[number];
type OwnId = `own:${string}`;
export type ProviderId = BuiltInId | OwnId;

/** An agent the user has added in the settings: any program that speaks the Agent Client Protocol. */
export interface OwnAgent {
  id: OwnId;
  name: string;
  /** Starts it for a chat, for example `gemini --acp`. */
  command: string;
  /** Starts it in a terminal; without it the program of `command` alone. */
  inTerminal?: string;
}

/** The agent of everything that names none: the first versions of the app knew only this one. */
export const FIRST_AGENT: ProviderId = "claude";

let own: OwnAgent[] = [];

/** Follows the settings, as the language does. */
export function setOwnAgents(agents: OwnAgent[]): void {
  own = agents;
}

export const ownAgent = (id: string): OwnAgent | undefined => own.find((one) => one.id === id);

export const allAgents = (): ProviderId[] => [...PROVIDERS, ...own.map(({ id }) => id)];

const isBuiltIn = (id: string): id is BuiltInId => Object.hasOwn(AGENTS, id);

/** The saved state may name an agent of another version of the app, or one the user has removed. */
export const isAgent = (id: string): id is ProviderId => isBuiltIn(id) || ownAgent(id) !== undefined;

/** An agent nobody knows has only its name, so its tabs can be shown and closed. */
export function aboutAgent(id: ProviderId): AgentDescription {
  if (isBuiltIn(id)) return AGENTS[id];
  const known = ownAgent(id);
  return known ? describeAcp(known.name) : describeAcp(id, { keeps: [] });
}

/** Those with accounts, each account in a folder of its own. */
export const agentsWithAccounts = (): ProviderId[] => PROVIDERS.filter((id) => aboutAgent(id).profile);

export function profileOf(id: ProviderId): AgentProfile {
  const { profile, name } = aboutAgent(id);
  if (!profile) throw new Error(`${name} has no accounts here.`);
  return profile;
}

/** Those the user works with. The others keep their tabs, accounts and conversations until they are switched on again. */
export const agentsOn = ({ agentsOff }: { agentsOff: string[] }): ProviderId[] =>
  allAgents().filter((id) => !agentsOff.includes(id));

/** The agent a new chat of a project gets: the last one that worked there, if it is not switched off. */
export function usualAgent({ provider }: { provider: ProviderId }, settings: { agentsOff: string[] }): ProviderId {
  const on = agentsOn(settings);
  return on.includes(provider) ? provider : (on[0] ?? provider);
}
