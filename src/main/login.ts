import { t } from "@shared/texts";
import type { Host } from "./env/host-contract";

/** Takes over the variables of a terminal of the user, for the core and for what is started from the window. */
export async function takeLoginVariables(ask: Host["loginVariables"], tell: (message: string) => void): Promise<void> {
  if (!ask) return;
  const told = await ask();
  // Every shell has at least PATH and HOME.
  if (Object.keys(told).length === 0) tell(t().app.loginSilent);
  Object.assign(process.env, told);
}
