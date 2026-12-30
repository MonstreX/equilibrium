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
/** `null`: the program does not tell it, or is not there. */
const useVersions = create<Record<string, string | null>>(() => ({}));

const askedOf = ({ provider, account }: Worker): Asked => [provider, account?.id ?? null];
const keyOf = (env: EnvId, [provider, accountId]: Asked) => `${env} ${provider} ${accountId ?? ""}`;
const put = (key: string, known: Known) => useKnown.setState({ [key]: known });

async function renew(env: EnvId, asked: Asked, isForced = false): Promise<void> {
  const key = keyOf(env, asked);
  const known = useKnown.getState()[key];
  if (known?.isAsking) return;
  if (!isForced && known?.check?.state === "ready" && Date.now() - known.at < FRESH_MS) return;
  put(key, { check: known?.check, at: known?.at ?? 0, isAsking: true });
  const [provider, accountId] = asked;
  await bridge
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
    for (const asked of JSON.parse(all) as Asked[]) void renew(env, asked);
  }, [env, all]);
}

/** The state of one worker, renewed now. */
export function useCheck(env: EnvId, worker: Worker): AgentCheck | undefined {
  useRenewedChecks(env, [worker]);
  return useChecks(env)(worker);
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

/** When an agent has answered last, and whether one is being asked. */
export function useLastLook(): { at: number; isAsking: boolean } {
  const at = useKnown((all) => Math.max(0, ...Object.values(all).map((known) => known.at)));
  const isAsking = useKnown((all) => Object.values(all).some((known) => known.isAsking));
  return { at, isAsking };
}

const versionKey = (env: EnvId, provider: ProviderId) => `${env} ${provider}`;

function askVersion(env: EnvId, provider: ProviderId): void {
  bridge
    .invoke("agentVersion", env, provider)
    .catch(() => null)
    .then((version) => useVersions.setState({ [versionKey(env, provider)]: version }));
}

/** The version of the program in a system; nothing as long as it is not known. */
export function useVersion(env: EnvId, provider: ProviderId): string | null {
  useEffect(() => askVersion(env, provider), [env, provider]);
  return useVersions((all) => all[versionKey(env, provider)] ?? null);
}

/**
 * Asks for everything that is known of these workers now, however fresh it is: also for the limits of the accounts that
 * work. One in a system that does not run has none to tell, and no system is started for it.
 */
export async function renewNow(places: { env: EnvId; worker: Worker }[]): Promise<void> {
  const versions = useVersions.getState();
  const again = new Map<string, () => void>();
  for (const { env, worker } of places) {
    const key = versionKey(env, worker.provider);
    if (key in versions) again.set(key, () => askVersion(env, worker.provider));
  }
  for (const ask of again.values()) ask();
  await Promise.all(places.map(({ env, worker }) => renew(env, askedOf(worker), true)));
  const isReady = ({ env, worker }: (typeof places)[number]) =>
    useKnown.getState()[keyOf(env, askedOf(worker))]?.check?.state === "ready";
  const ids = places.filter(isReady).flatMap(({ worker }) => worker.account?.id ?? []);
  if (ids.length > 0) send("refreshLimits", ids, true);
}
