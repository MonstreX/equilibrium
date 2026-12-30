import { NO_PROJECT, shellEnv } from "@shared/accounts";
import type { TerminalTab } from "@shared/types";
import { homeOf } from "../env/run";
import type { Store } from "../store";
import type { Home } from "./shells";

/** The place a terminal belongs to: its project, and without one the home folder of its system. */
export async function homeFor(store: Pick<Store, "project">, { projectId, shell }: TerminalTab): Promise<Home> {
  if (projectId !== NO_PROJECT) return store.project(projectId);
  const env = shellEnv(shell);
  return { env, path: await homeOf(env) };
}
