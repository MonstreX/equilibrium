import { aboutAgent, type ProviderId } from "@shared/agents";
import type { AgentCheck } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { Account, EnvId } from "@shared/types";
import { moduleOf } from "../agents";
import type { Store } from "../store";
import { isAwake } from "./searches";

/** Asks the agent itself whether it is there and logged in. This uses no limits and starts no system of WSL. */
export async function checkAgent(
  store: Store,
  env: EnvId,
  provider: ProviderId,
  accountId?: string,
): Promise<AgentCheck> {
  const account = accountId === undefined ? undefined : store.account(accountId);
  if (account && account.provider !== provider) throw new Error(t().common.otherAgent);
  if (account && account.env !== env) throw new Error(t().common.otherEnv);
  const { isInstalled, accounts } = moduleOf(provider);
  if (!(await isAwake(env))) return { state: "asleep" };
  if (!(await isInstalled(env))) return { state: "missing" };
  if (!accounts) return { state: "ready" };
  // Without an account on the list the agent may still work, as with a key of the API: then it says so itself.
  const usual: Account = { id: "", provider, env, name: aboutAgent(provider).name, dir: null };
  const { loggedIn, error } = await accounts.status(account ?? usual);
  if (error) return { state: "failed", reason: error };
  return { state: loggedIn ? "ready" : "loggedOut" };
}
