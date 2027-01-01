import type { SystemInfo } from "@shared/api";
import { serverOf } from "@shared/env";
import type { Machine, MachineProgress, MachineQuestion, MachineStage, MachineState } from "@shared/machines";
import { t } from "@shared/texts";
import type { AppState, EnvId, Project } from "@shared/types";
import { create } from "zustand";
import { askWhich, bridge, changeSettings, settingsNow, showError, useSettings, useView } from "./state";

/** The connections to the servers. The process with the window has them, and a page that is loaded anew asks for them. */
export const useMachines = create<{ states: MachineState[]; questions: MachineQuestion[] }>(() => ({
  states: [],
  questions: [],
}));

export function connectMachines(): void {
  bridge.on("machines", (states) => useMachines.setState({ states }));
  bridge.on("machineQuestions", (questions) => useMachines.setState({ questions }));
  bridge.invoke("machineStates").then((states) => useMachines.setState({ states }), showError);
  bridge.invoke("machineQuestions").then((questions) => useMachines.setState({ questions }), showError);
}

export const envOfServer = (id: string): EnvId => `ssh:${id}`;

/** In these the app has nothing to do with the server until the user wants it. */
const RESTING = new Set<MachineStage>(["off", "failed", "taken"]);
export const isResting = (stage: MachineStage): boolean => RESTING.has(stage);

/** A server as the user knows it. */
export function usePlace(machineId: string): {
  name: string;
  stage: MachineStage;
  problem?: string;
  progress?: MachineProgress;
} {
  const name = useSettings().machines.find(({ id }) => id === machineId)?.name ?? t().machines.unnamed;
  const state = useMachines((view) => view.states.find(({ id }) => id === machineId));
  return { name, stage: state?.stage ?? "off", problem: state?.problem, progress: state?.progress };
}

const isOnline = (states: MachineState[], server: string): boolean =>
  states.some(({ id, stage }) => id === server && stage === "online");

/** Those whose folders can be looked at now. */
export function useOnlineServers(): Machine[] {
  const { machines } = useSettings();
  const states = useMachines((view) => view.states);
  return machines.filter(({ id }) => isOnline(states, id));
}

/** All servers, as systems in which conversations may be kept. */
export function useServerSystems(): SystemInfo[] {
  const { machines } = useSettings();
  const states = useMachines((view) => view.states);
  return machines.map(({ id }) => ({ env: envOfServer(id), isRunning: isOnline(states, id) }));
}

/** The server of the project, if it is on one that is not connected: then nothing in it can be reached. */
export function useGoneServer(project: Pick<Project, "env"> | undefined): string | undefined {
  const server = (project && serverOf(project.env)) ?? undefined;
  const isThere = useMachines(({ states }) => server !== undefined && isOnline(states, server));
  return isThere ? undefined : server;
}

/** The same at this moment: the server cannot hear what is wanted of the project. */
export function isUnheard({ env }: Pick<Project, "env">): boolean {
  const server = serverOf(env);
  return server !== null && !isOnline(useMachines.getState().states, server);
}

/** The server of the project a tab belongs to, or nothing if it is on this computer. */
export function serverOfTab(tabId: string, app = useView.getState().app): string | null {
  const { projects = [], tabs = [] } = app ?? {};
  const projectId = tabs.find(({ id }) => id === tabId)?.projectId;
  const project = projects.find(({ id }) => id === projectId);
  return project ? serverOf(project.env) : null;
}

type Reach = Pick<AppState, "projects" | "away" | "parted">;

/** Its server is not connected. Its tabs have gone with the connection, or they are only there to be looked at. */
export function isAway(projectId: string): boolean {
  const { app } = useView.getState();
  return app !== null && !isInReach(app, projectId);
}

function isInReach({ projects, away = [], parted = [] }: Reach, projectId: string): boolean {
  const server = serverOf(projects.find(({ id }) => id === projectId)?.env ?? "linux");
  return server === null || !(away.includes(server) || parted.includes(server));
}

/** The same for a component, which is drawn anew when that changes. */
export const useIsAway = (projectId: string): boolean =>
  useView(({ app }) => app !== null && !isInReach(app, projectId));

/** The server of the project, if its connection is being restored and its tabs stay as they were. */
export const usePartedServer = (project: Pick<Project, "env"> | undefined): string | undefined =>
  useView(({ app }) => app?.parted?.find((id) => project && serverOf(project.env) === id));

/** The projects in which something can begin now. */
export const inReach = (reach: Reach): Project[] =>
  reach.projects.filter(({ id, inactive }) => !inactive && isInReach(reach, id));

const stateOf = (machineId: string): MachineState =>
  useMachines.getState().states.find(({ id }) => id === machineId) ?? { id: machineId, stage: "off" };

/** Why it could not be connected, if anybody knows. */
export const problemOf = (machineId: string): string | undefined => stateOf(machineId).problem;

/** Connects and waits until it is known whether it has worked. */
export async function connectServer(id: string): Promise<boolean> {
  await bridge.invoke("connectMachine", id);
  return new Promise((resolve) => {
    let stop: () => void = () => undefined;
    const look = () => {
      const { stage } = stateOf(id);
      const isKnown = stage === "online" || isResting(stage);
      if (!isKnown) return false;
      stop();
      resolve(stage === "online");
      return true;
    };
    if (!look()) stop = useMachines.subscribe(look);
  });
}

/** A new server, or other data of one that is there. */
export function keepServer(machine: Machine): Promise<void> {
  const { machines } = settingsNow();
  const isKnown = machines.some(({ id }) => id === machine.id);
  return bridge.invoke("updateSettings", {
    machines: isKnown ? machines.map((one) => (one.id === machine.id ? machine : one)) : [...machines, machine],
  });
}

export function dropServer(id: string): void {
  changeSettings({ machines: settingsNow().machines.filter((one) => one.id !== id) });
}

/** Its projects go from the list with it, so the user is asked first. */
export async function removeServer({ id, name }: Machine): Promise<void> {
  const projects = useView.getState().app?.projects ?? [];
  const count = projects.filter(({ env }) => serverOf(env) === id).length;
  const { removeTitle, removeText, endThere } = t().servers;
  const question = { title: removeTitle(name), text: removeText(count), action: t().words.remove };
  // Without a connection nobody can end anything there.
  const more = isOnline(useMachines.getState().states, id) ? endThere : undefined;
  const answer = count === 0 || (await askWhich({ ...question, more }));
  if (answer === "more") await bridge.invoke("stopMachine", id);
  if (answer) dropServer(id);
}
