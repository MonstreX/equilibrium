import { agentsOn } from "@shared/agents";
import type { KeptSessions, SavedSession, SystemInfo } from "@shared/api";
import { isServer, serverOf } from "@shared/env";
import { changed, type SessionChange } from "@shared/sessions";
import type { AppState, EnvId, Project, ProviderId } from "@shared/types";
import { useEffect, useRef, useState } from "react";
import { worksIn } from "./accounts";
import { connectServer, problemOf, useServerSystems } from "./machines";
import type { Wanted } from "./sessions";
import { bridge, send, showError } from "./state";
import { TextReader, type TextState } from "./texts";

type ReadState = "waiting" | "reading" | "done" | "paused" | "failed";

/** The conversations of one agent in one system. */
export interface Part {
  env: EnvId;
  provider: ProviderId;
  sessions: SavedSession[];
  state: ReadState;
  /** When all of them were read last. */
  at?: number;
  problem?: string;
}

export interface Found {
  /** The systems are not known yet, only some of them. */
  isLooking: boolean;
  systems: SystemInfo[];
  /** Systems the user does not want to look into. */
  skipped: EnvId[];
  parts: Part[];
  texts: TextState;
}

const NO_TEXTS: TextState = { total: 0, left: 0, state: "done", isPartial: false, turn: 0 };
const NOTHING: Found = { isLooking: true, systems: [], skipped: [], parts: [], texts: NO_TEXTS };

interface Asked {
  /** Only its conversations, whatever systems there are. */
  project?: Pick<Project, "id" | "env">;
  providers: ProviderId[];
  skipped: EnvId[];
  servers: SystemInfo[];
}

const nameOf = ({ env, provider }: Pick<Part, "env" | "provider">) => `${env} ${provider}`;
const fileOf = ({ sessionId, place }: SavedSession) => `${sessionId} ${place}`;

/** What has been read replaces what was known before, and the rest stays. */
function joined(before: SavedSession[], read: SavedSession[]): SavedSession[] {
  const files = new Set(read.map(fileOf));
  return [...before.filter((one) => !files.has(fileOf(one))), ...read];
}

/** Looks for saved conversations while a window with them is open. */
export class Listing {
  private found: Found;
  private kept: KeptSessions[] = [];
  /**
   * The last question for each part, with what the user has changed since: the core may have read it before that. An
   * answer to an older question comes too late.
   */
  private readonly asked = new Map<string, SessionChange[]>();
  private readonly texts: TextReader;
  private isPaused = false;
  private isOver = false;

  constructor(
    private readonly wanted: Asked,
    private readonly onChange: (found: Found) => void,
  ) {
    this.found = { ...NOTHING, skipped: wanted.project ? [] : wanted.skipped };
    this.texts = new TextReader(wanted.project, (texts) => this.show({ texts }));
  }

  async open(): Promise<void> {
    const { project, servers } = this.wanted;
    const kept = bridge.invoke("keptSessions").then((lists) => this.showKept(lists), showError);
    const own = { env: project?.env ?? bridge.host, isRunning: true };
    this.takeSystems(isServer(own.env) ? [] : [own]);
    this.takeServers(servers);
    if (project) this.show({ isLooking: false });
    else await this.findSystems();
    await kept;
  }

  /** What is known of the connections now. One that has just been connected is looked into without a question. */
  takeServers(servers: SystemInfo[]): void {
    const { project } = this.wanted;
    const { systems } = this.found;
    const wanted = project ? servers.filter(({ env }) => env === project.env) : servers;
    const changed = wanted.filter((one) => one.isRunning !== isRunning(this.found, one.env));
    for (const { env } of changed) {
      // What was asked before the cut has no answer any more.
      for (const provider of this.wanted.providers) this.asked.delete(nameOf({ env, provider }));
      this.changeParts((part) => (part.env === env ? { state: "waiting", problem: undefined } : null));
    }
    this.takeSystems([...systems.filter(({ env }) => !isServer(env)), ...wanted]);
    for (const one of changed) if (one.isRunning) this.askKept(one.env);
  }

  /** Nothing goes on without the window. */
  close(): void {
    this.isOver = true;
    this.texts.close();
    send("stopListing");
  }

  pause(): void {
    this.isPaused = true;
    this.changeParts((part) => (part.state === "reading" || part.state === "waiting" ? { state: "paused" } : null));
    this.texts.pause();
    send("stopListing");
  }

  goOn(): void {
    this.isPaused = false;
    this.texts.goOn();
    this.readRest();
  }

  /** Reads everything again; what is known stays until then. */
  async refresh(): Promise<void> {
    this.isPaused = false;
    // Also what is being read now: it may have begun before the change the user is waiting for.
    send("stopListing");
    this.changeParts(() => ({ state: "waiting" }));
    this.texts.goOn();
    this.readRest();
    if (!this.wanted.project) await this.findSystems();
  }

  choose(env: EnvId, isWanted: boolean): void {
    const others = this.found.skipped.filter((one) => one !== env);
    this.show({ skipped: isWanted ? others : [...others, env] });
    send("skipSystem", env, !isWanted);
    if (isWanted) {
      this.readRest();
      for (const part of partsOf(this.found, env)) if (part.state === "done") this.texts.add(part);
    } else {
      this.texts.drop(env);
      this.changeParts((part) => (part.env === env && part.state === "reading" ? { state: "waiting" } : null));
      send("stopListing", env);
    }
  }

  /** Starts a system of WSL by looking into it: it runs when that has an answer. A server is connected first. */
  start(env: EnvId): void {
    const server = serverOf(env);
    if (server !== null) return void this.connect(env, server);
    for (const part of this.found.parts) if (part.env === env) void this.read(part, true);
  }

  private async connect(env: EnvId, server: string): Promise<void> {
    this.changeParts((part) => (part.env === env ? { state: "reading" } : null));
    // `takeServers` has more to do then, and does it.
    if (await connectServer(server).catch(showError)) return;
    this.changeParts((part) => (part.env === env ? { state: "waiting" } : null));
    const problem = problemOf(server);
    if (problem && !this.isOver) showError(new Error(problem));
  }

  /** A server that does not answer to this fails with its list, too, and that is told. */
  private askKept(env: EnvId): void {
    bridge.invoke("keptSessions", env).then(
      (lists) => {
        this.kept = [...this.kept.filter((one) => one.env !== env), ...lists];
        this.changeParts((part) => (part.env === env && part.state !== "done" ? this.withKept(part) : null));
      },
      () => undefined,
    );
  }

  /** Shows a change of a conversation and its copies at once; `null` takes only this one away. */
  change(session: SavedSession, patch: Partial<SavedSession> | null): void {
    const { env, provider } = session;
    this.asked.get(nameOf(session))?.push({ ref: session, patch });
    this.changeParts((part) =>
      part.env === env && part.provider === provider
        ? { sessions: changed(part.sessions, { ref: session, patch }) }
        : null,
    );
  }

  private show(patch: Partial<Found>): void {
    if (this.isOver) return;
    this.found = { ...this.found, ...patch };
    this.onChange(this.found);
  }

  private changeParts(change: (part: Part) => Partial<Part> | null): void {
    this.show({ parts: this.found.parts.map((part) => ({ ...part, ...change(part) })) });
  }

  private async findSystems(): Promise<void> {
    try {
      const own = await bridge.invoke("listSystems");
      this.takeSystems([...own, ...this.found.systems.filter(({ env }) => isServer(env))]);
    } catch (error) {
      showError(error as Error);
    } finally {
      this.show({ isLooking: false });
    }
  }

  private setRunning(env: EnvId, isRunning: boolean): void {
    this.show({ systems: this.found.systems.map((one) => (one.env === env ? { env, isRunning } : one)) });
  }

  private takeSystems(systems: SystemInfo[]): void {
    const { parts } = this.found;
    const partOf = (env: EnvId, provider: ProviderId): Part =>
      parts.find((one) => one.env === env && one.provider === provider) ??
      this.withKept({ env, provider, sessions: [], state: "waiting" });
    this.show({ systems, parts: systems.flatMap(({ env }) => this.wanted.providers.map((one) => partOf(env, one))) });
    this.readRest();
  }

  private showKept(lists: KeptSessions[]): void {
    this.kept = [...lists, ...this.kept];
    this.show({ parts: this.found.parts.map((part) => (part.state === "done" ? part : this.withKept(part))) });
    if (!this.found.isLooking) return;
    // WSL may take seconds to name its systems.
    const { systems } = this.found;
    const more = new Set(lists.map(({ env }) => env).filter((env) => systems.every((one) => one.env !== env)));
    this.takeSystems([...systems, ...[...more].map((env) => ({ env, isRunning: false }))]);
  }

  private withKept(part: Part): Part {
    const kept = this.kept.find(({ env, provider }) => env === part.env && provider === part.provider);
    if (!kept || part.sessions.length > 0) return part;
    const { project } = this.wanted;
    const sessions = project ? kept.sessions.filter(({ projectId }) => projectId === project.id) : kept.sessions;
    return { ...part, sessions, at: kept.at };
  }

  /** Reads what has not been read yet, as far as the user wants it and no system has to be started. */
  private readRest(): void {
    const { skipped, parts } = this.found;
    const isOpen = (env: EnvId) => isRunning(this.found, env) && !skipped.includes(env);
    const rest = parts.filter(({ env, state }) => isOpen(env) && (state === "waiting" || state === "paused"));
    if (this.isPaused) this.changeParts((part) => (rest.includes(part) ? { state: "paused" } : null));
    else for (const part of rest) void this.read(part);
  }

  private async read({ env, provider }: Part, mayStart = false): Promise<void> {
    if (this.isOver) return;
    const { project } = this.wanted;
    const name = nameOf({ env, provider });
    const question: SessionChange[] = [];
    this.asked.set(name, question);
    const change = (patch: (part: Part) => Partial<Part>) => {
      if (this.asked.get(name) !== question) return;
      this.changeParts((part) => (part.env === env && part.provider === provider ? patch(part) : null));
    };
    change(({ sessions }) => ({
      ...{ state: "reading", problem: undefined },
      sessions: sessions.map((one) => ({ ...one, isOld: true })),
    }));
    try {
      const where = project ? { projectId: project.id } : { env };
      // Whoever looks for the conversations of one project wants them also if its system has to be started.
      const answer = await bridge.invoke("listSessions", where, provider, mayStart || project !== undefined);
      if (this.asked.get(name) !== question) return;
      const sessions = question.reduce(changed, answer.sessions);
      this.setRunning(env, !answer.isStopped);
      // After a stop the part keeps the state it has got by that.
      if (answer.isWhole) {
        change(() => ({ sessions, state: "done", at: Date.now() }));
        this.texts.add({ env, provider });
      } else if (answer.isStopped) change(() => ({ state: "waiting" }));
      else change((part) => ({ sessions: joined(part.sessions, sessions) }));
    } catch (error) {
      change(() => ({ state: "failed", problem: (error as Error).message }));
      // Without the line of systems nothing else would tell it.
      if (project && !this.isOver && this.asked.get(name) === question) showError(error as Error);
    }
  }
}

/** Whom to ask: in all systems every agent, in that of a project those the user has an account of. */
export function providersOf(
  { accounts, projects, settings }: Pick<AppState, "accounts" | "projects" | "settings">,
  { projectId, provider }: Wanted,
): ProviderId[] {
  const project = projects.find(({ id }) => id === projectId);
  // An agent that was asked for tells itself why it has none.
  if (provider) return [provider];
  const agents = agentsOn(settings);
  if (!project) return agents;
  return agents.filter((one) => worksIn({ accounts, projects }, project, one));
}

/** Looks for the conversations while the component is there. */
export function useListing(app: AppState, wanted: Wanted): { found: Found; listing: Listing | null } {
  const [found, setFound] = useState(NOTHING);
  const listing = useRef<Listing>(null);
  const project = app.projects.find(({ id }) => id === wanted.projectId);
  const asked = JSON.stringify({
    project: project && { id: project.id, env: project.env },
    providers: providersOf(app, wanted),
  });
  // The window itself changes them from here on.
  const skipped = useRef(app.skippedSystems);
  const systems = useServerSystems();
  const known = JSON.stringify(systems);
  const servers = useRef(systems);
  servers.current = systems;
  useEffect(() => {
    const about: Omit<Asked, "skipped" | "servers"> = JSON.parse(asked);
    const own = new Listing({ ...about, skipped: skipped.current, servers: servers.current }, (now) => {
      if (!about.project) skipped.current = now.skipped;
      setFound(now);
    });
    listing.current = own;
    void own.open();
    return () => own.close();
  }, [asked]);
  useEffect(() => listing.current?.takeServers(JSON.parse(known)), [known]);
  return { found, listing: listing.current };
}

type SystemState = ReadState | "skipped" | "stopped";

/** The first of them that is true for one of the agents tells about the system. */
const ORDER: ReadState[] = ["reading", "failed", "paused", "waiting"];

export const isRunning = ({ systems }: Pick<Found, "systems">, env: EnvId): boolean =>
  systems.some((one) => one.env === env && one.isRunning);

export function systemState(found: Found, env: EnvId): SystemState {
  if (found.skipped.includes(env)) return "skipped";
  const states = found.parts.flatMap((part) => (part.env === env ? [part.state] : []));
  if (!isRunning(found, env) && !states.includes("reading")) return found.isLooking ? "waiting" : "stopped";
  return ORDER.find((state) => states.includes(state)) ?? "done";
}

/** Whether there is something to be paused, or to go on after a pause. */
export function searchState(found: Found): "reading" | "paused" | "done" {
  const states = found.systems.map(({ env }) => systemState(found, env));
  const all = [...states, found.texts.state];
  return (["reading", "paused"] as const).find((state) => all.includes(state)) ?? "done";
}

export const partsOf = ({ parts }: Found, env: EnvId): Part[] => parts.filter((part) => part.env === env);

/** The time of the oldest data that are shown for a system, if they are from before. */
export function dataTime(found: Found, env: EnvId): number | undefined {
  const times = partsOf(found, env).flatMap(({ at, state }) => (state === "done" ? [] : (at ?? [])));
  return times.length > 0 ? Math.min(...times) : undefined;
}

/** The newest first, without the systems the user does not want. */
export const sessionsOf = ({ parts, skipped }: Found): SavedSession[] =>
  parts
    .filter(({ env }) => !skipped.includes(env))
    .flatMap(({ sessions }) => sessions)
    .sort((a, b) => b.updatedAt - a.updatedAt);
