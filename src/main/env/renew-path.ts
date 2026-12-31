import { host } from "./host";
import type { Host } from "./host-contract";

/** Everybody who asks within this time gets the same answer. */
const FRESH_MS = 5000;
let renewing: Promise<void> | undefined;

/**
 * Looks where the terminals of the user find their programs now: something may have been installed since the core has
 * started, which may have been days ago. In Windows a new program is on the PATH only for what is started after it.
 */
export function renewPath(ask: Host["loginVariables"] = host.loginVariables): Promise<void> {
  if (!ask) return Promise.resolve();
  renewing ??= ask().then(({ PATH }) => {
    if (PATH) process.env.PATH = PATH;
    setTimeout(() => {
      renewing = undefined;
    }, FRESH_MS).unref();
  });
  return renewing;
}
