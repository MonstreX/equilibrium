import { t } from "@shared/texts";
import type { EnvId } from "@shared/types";
import { holderOf, nameOf } from "../../env/holder";
import type { Holder } from "../../env/host";
import { joinEnv } from "../../env/paths";

/** Only one program may write into a conversation, and Codex refuses all others in these words. */
const REFUSED = /already has an active writer/i;
/**
 * Codex in a terminal leaves the conversations to a service that goes on without it. That lets go of one about a minute
 * after its last window was closed.
 */
const SERVICE = /--managed-daemon|app-server-daemon/;

function reasonOf(holder: Holder | undefined): string {
  const { service, tab, program, unknown } = t().agents.heldBy;
  if (!holder) return unknown;
  // A service that was started from a tab has its mark, but it does not end with the tab.
  if (SERVICE.test(holder.programs[0].line)) return service("Codex");
  if (holder.isOwn) return tab;
  // The app of the same maker is called `Codex`, and it has a window the user can close.
  const name = nameOf(holder, /^codex/);
  return name ? program(name) : unknown;
}

/** Says who holds the conversation if Codex has refused it for that; any other error stays as it is. */
export async function withHolder(error: Error, env: EnvId, home: string, threadId: unknown): Promise<Error> {
  if (!REFUSED.test(error.message) || typeof threadId !== "string") return error;
  const lock = joinEnv(env, home, "thread-writer-locks", `${threadId}.lock`);
  return new Error(reasonOf(await holderOf(env, lock)), { cause: error });
}
