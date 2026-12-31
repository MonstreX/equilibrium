import { isOpenIn } from "@shared/accounts";
import { aboutAgent } from "@shared/agents";
import type { FoundSessions, SavedSession, SessionRef, SystemInfo } from "@shared/api";
import { distroOf, isHost } from "@shared/env";
import { ownProjects } from "@shared/machines";
import { t } from "@shared/texts";
import type { EnvId, Project, ProviderId } from "@shared/types";
import type { KeptSession } from "../chat/agent";
import { conversationsKey, goneFolders, realPath } from "../env/folders";
import { host } from "../env/host";
import { claudeProjectKey, spelled } from "../env/paths";
import { listDistros, runningDistros } from "../env/run";
import type { Handlers } from "./dispatch";
import { isAwake } from "./searches";
import { forget, type TextParts } from "./texts";

/** Claude Code keeps it for another folder than the one it was held in: its project has moved. */
const isMoved = ({ env, place, folder }: SavedSession): boolean =>
  place !== undefined && spelled(env, claudeProjectKey(folder)) !== spelled(env, place);

/**
 * Finds the project of a conversation. An agent writes down where a link leads, and a project may be opened by it. The
 * folder Claude Code keeps a conversation in tells less than the path: many paths have the same one.
 * `isQuick`: no links are followed in WSL, whose system may have to be started for that.
 */
async function projectFinder(
  projects: Project[],
  env: EnvId,
  isQuick = false,
): Promise<(one: SavedSession) => Project | undefined> {
  const byPath = new Map<string, Project>();
  const byPlace = new Map<string, Project>();
  const add = async (project: Project) => {
    const [real, place] =
      isQuick && !isHost(env)
        ? [null, claudeProjectKey(project.path)]
        : await Promise.all([
            realPath(env, project.path).catch(() => null),
            conversationsKey(env, project.path).catch(() => null),
          ]);
    for (const path of [project.path, real]) if (path) byPath.set(spelled(env, path), project);
    if (place) byPlace.set(spelled(env, place), project);
  };
  await Promise.all(projects.filter((project) => project.env === env).map(add));
  return (one) =>
    (isMoved(one) ? byPlace.get(spelled(env, one.place ?? "")) : undefined) ??
    (one.folder ? byPath.get(spelled(env, one.folder)) : undefined);
}

/** With its project; one that has moved with it is there now. */
const withProject = (
  { beside: _, file: __, ...one }: KeptSession,
  project: Pick<Project, "id" | "path"> | undefined,
): SavedSession => ({
  ...one,
  projectId: project?.id,
  folder: project && isMoved(one) ? project.path : one.folder,
});

interface Asked {
  env: EnvId;
  provider: ProviderId;
  project?: Project;
  mayStart?: boolean;
}

/** Saved conversations of all agents, also of folders that are no project. */
export function sessionHandlers({ store, chats, listed, texts, searches }: TextParts) {
  /** All that an agent has kept in a system, or only what belongs to a project. */
  const search = ({ env, provider, project, mayStart }: Asked): Promise<FoundSessions> =>
    searches.run(env, async (signal) => {
      if (!mayStart && !(await isAwake(env))) return { sessions: [], isWhole: false, isStopped: true };
      const { sessions: keeper } = chats.provider(provider);
      const place = project && (await conversationsKey(env, project.path).catch(() => undefined));
      const where = { env, provider, path: project?.path, place };
      const { sessions, isWhole } = await listed.read(where, keeper, signal);
      if (isWhole && !project) await forget(texts.keep(env, provider, sessions));
      const projectOf = project ? () => project : await projectFinder(ownProjects(store.state.projects), env);
      return { sessions: sessions.map((one) => withProject(one, projectOf(one))), isWhole };
    });
  const isHidden = (env: EnvId) => store.state.settings.hiddenDistros.includes(distroOf(env) ?? "");
  /** The agent would go on writing into a file that is gone. */
  const refuseOpen = ({ sessionId }: SessionRef) => {
    const tab = store.state.tabs.find((one) => isOpenIn(one, sessionId));
    if (tab) throw new Error(t().conversation.isOpen(tab.title));
  };
  const remove = async (session: SessionRef) => {
    await chats.provider(session.provider).sessions.remove(session.env, session.sessionId, session.place);
    listed.change(session, null);
    store.update((state) => {
      state.chains = state.chains.filter(({ sessionId }) => sessionId !== session.sessionId);
    });
    await forget(texts.remove(session));
  };
  return {
    listSystems: async (): Promise<SystemInfo[]> => {
      const [all, running] = await Promise.all([listDistros(), runningDistros()]);
      const systems = all.map((name): SystemInfo => ({ env: `wsl:${name}`, isRunning: running.includes(name) }));
      return [{ env: host.env, isRunning: true }, ...systems.filter(({ env }) => !isHidden(env))];
    },
    skipSystem: (env, isSkipped) =>
      store.update((state) => {
        const others = state.skippedSystems.filter((one) => one !== env);
        state.skippedSystems = isSkipped ? [...others, env] : others;
      }),
    keptSessions: (wanted?: EnvId) => {
      const lists = listed.all().filter(({ env }) => (wanted ?? env) === env && !isHidden(env));
      return Promise.all(
        lists.map(async ({ env, provider, at, sessions }) => {
          const projectOf = await projectFinder(ownProjects(store.state.projects), env, true);
          const shown = sessions.map((one) => ({ ...withProject(one, projectOf(one)), isOld: true }));
          return { env, provider, at, sessions: shown };
        }),
      );
    },
    listSessions: async (where, provider, mayStart?: boolean) => {
      if ("env" in where) return search({ env: where.env, provider, mayStart });
      const project = store.project(where.projectId);
      return search({ env: project.env, provider, project, mayStart });
    },
    stopListing: (env?: EnvId) => searches.stop(env),
    goneFolders: async (env, folders) => ((await isAwake(env)) ? goneFolders(env, folders) : []),
    checkSession: async ({ env, provider, sessionId, place, folder }) =>
      chats.provider(provider).sessions.check?.(env, sessionId, place, folder),
    renameSession: async (session, title) => {
      await chats.provider(session.provider).sessions.rename(session.env, session.sessionId, title);
      listed.change(session, { title });
    },
    archiveSession: async (session, archived) => {
      if (archived) refuseOpen(session);
      await chats.provider(session.provider).sessions.archive(session.env, session.sessionId, archived);
      listed.change(session, { isArchived: archived });
    },
    deleteSession: async (session, older = []) => {
      for (const one of [...older, session]) refuseOpen(one);
      // Not every agent can delete. If this one stays, the chat stays whole; an older one is then a conversation of its own.
      await remove(session);
      const left: { sessionId: string; reason: string }[] = [];
      for (const one of older) {
        await remove(one).catch(({ message }: Error) => {
          const reason = `${aboutAgent(one.provider).name}: ${message}`;
          if (message !== t().conversation.gone) left.push({ sessionId: one.sessionId, reason });
        });
      }
      return left;
    },
  } satisfies Partial<Handlers>;
}
