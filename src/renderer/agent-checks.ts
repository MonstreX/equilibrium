import type { AgentCheck } from "@shared/session-choice";
import type { EnvId, Project, ProviderId } from "@shared/types";
import { useEffect } from "react";
import { create } from "zustand";
import type { Worker } from "./choices";
import { bridge, send } from "./state";

/** A login that works seldom ends, and asking starts the agent. Everything else is asked anew every time. */
const FRESH_MS = 5 * 60_000;

/** Provider and account, as they can be compared from one drawing to the next. */
type Asked = [ProviderId, string | null];

interface Known {
  check?: AgentCheck;
  at: number;
  isAsking: boolean;
}

/** What the agents have told last, as long as the window is open. */
const useKnown = create<Record<string, Known>>(() => ({}));

const askedOf = ({ provider, account }: Worker): Asked => [provider, account?.id ?? null];
const keyOf = (env: EnvId, [provider, accountId]: Asked) => `${env} ${provider} ${accountId ?? ""}`;
const put = (key: string, known: Known) => useKnown.setState({ [key]: known });

function renew(env: EnvId, asked: Asked): void {
  const key = keyOf(env, asked);
  const known = useKnown.getState()[key];
  if (known?.isAsking) return;
  if (known?.check?.state === "ready" && Date.now() - known.at < FRESH_MS) return;
  put(key, { check: known?.check, at: 0, isAsking: true });
  const [provider, accountId] = asked;
  bridge
    .invoke("checkAgent", env, provider, ...(accountId === null ? [] : [accountId]))
    .catch((error: Error): AgentCheck => ({ state: "failed", reason: error.message }))
    .then((check) => put(key, { check, at: Date.now(), isAsking: false }));
}

/** What is known of the workers of a system. */
export function useChecks(env: EnvId): (worker: Worker) => AgentCheck | undefined {
  const known = useKnown();
  return (worker) => known[keyOf(env, askedOf(worker))]?.check;
}

/** Asks for the states of these workers. The last known ones stay on the screen until the new ones are there. */
export function useRenewedChecks(env: EnvId, workers: Worker[]): void {
  const all = JSON.stringify(workers.map(askedOf));
  useEffect(() => {
    for (const asked of JSON.parse(all) as Asked[]) renew(env, asked);
  }, [env, all]);
}

/** The states of these workers in a project, renewed now. The limits of their accounts are brought up to date, too. */
export function useStates(project: Project, workers: Worker[]): (worker: Worker) => AgentCheck | undefined {
  useRenewedChecks(project.env, workers);
  const ids = workers.flatMap(({ account }) => account?.id ?? []).join(" ");
  useEffect(() => {
    if (ids) send("refreshLimits", ids.split(" "));
  }, [ids]);
  return useChecks(project.env);
}
