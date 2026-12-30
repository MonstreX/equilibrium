import { aboutAgent } from "@shared/agents";
import type { SavedSession, SessionRef } from "@shared/api";
import type { SessionChoice, SessionView } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { EnvId, Project, ProviderId, Tab } from "@shared/types";
import { useEffect, useMemo, useState } from "react";
import { openUnder } from "./accounts";
import type { OlderPart } from "./chains";
import type { From, Worker } from "./choices";
import { goOn, goOnUnder, type PastChat } from "./past";
import { ask, bridge, showError, showNotice, useView } from "./state";

/** What of the saved conversations is wanted; without a project or an agent those of all. */
export interface Wanted {
  projectId?: string;
  provider?: ProviderId;
}

type Folders = Partial<Record<EnvId, string[]>>;

/** Each folder once. */
export function foldersOf(sessions: SavedSession[]): Folders {
  const folders: Folders = {};
  for (const env of new Set(sessions.map((one) => one.env))) {
    const all = sessions.flatMap((one) => (one.env === env && one.folder ? [one.folder] : []));
    folders[env] = [...new Set(all)].sort();
  }
  return folders;
}

/** Tells of a conversation whether its folder is not there any more; it may take a while to learn it. */
export function useGoneFolders(sessions: SavedSession[]): (session: SavedSession) => boolean {
  const [gone, setGone] = useState<Folders>({});
  const asked = useMemo(() => JSON.stringify(foldersOf(sessions)), [sessions]);
  useEffect(() => {
    let isCurrent = true;
    for (const [env, folders] of Object.entries(JSON.parse(asked) as Record<EnvId, string[]>))
      bridge.invoke("goneFolders", env as EnvId, folders).then((list) => {
        if (isCurrent) setGone((before) => ({ ...before, [env]: list }));
      }, showError);
    return () => {
      isCurrent = false;
    };
  }, [asked]);
  return ({ env, folder }) => gone[env]?.includes(folder) ?? false;
}

/** Every word is somewhere in what is known of the conversation. */
export function matches(session: SavedSession, query: string, projectName = ""): boolean {
  const { title, folder, branch, sessionId } = session;
  const known = [title || t().agents.untitled, projectName, folder, branch, sessionId].join("\n").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => known.includes(word));
}

const refOf = ({ env, provider, sessionId, place }: SavedSession): SessionRef => ({ env, provider, sessionId, place });

/** The project of a conversation, a new one if the user agrees. */
async function projectFor(session: SavedSession): Promise<Project | undefined> {
  const { env, folder, projectId } = session;
  const known = useView.getState().app?.projects.find(({ id }) => id === projectId);
  if (known || folder) await bridge.invoke("checkSession", { ...refOf(session), folder: known?.path ?? folder });
  if (known) {
    await bridge.invoke("setActiveProject", known.id);
    return known;
  }
  if (!folder) throw new Error(t().past.noFolder);
  const { addTitle, addText, addAction } = t().past;
  const agreed = await ask({ title: addTitle, text: addText(folder), action: addAction });
  return agreed ? bridge.invoke("addProject", { env, path: folder }) : undefined;
}

/** Opens a new session with an agent, whose tab is then the one that is shown. There is none if the user refuses. */
export async function openNew(
  project: Project,
  { provider, account, view }: Worker & { view: SessionView },
  /** Asked right before the tab opens: connecting the conversations of another account may take a while. */
  isWanted = () => true,
): Promise<Tab | undefined> {
  const accountId = account?.id;
  let tab: Tab | undefined;
  await openUnder(project, account, async () => {
    if (!isWanted()) return;
    tab = await (view === "chat"
      ? bridge.invoke("openChat", project.id, { provider, accountId })
      : bridge.invoke("openTerminal", project.id, { agent: provider, accountId }));
    await bridge.invoke("setActiveProject", project.id);
  });
  return tab;
}

/** Goes on with a conversation as the user has chosen, or else as it is usual in the chat that has asked for it. */
export async function openSession(
  session: SavedSession,
  { from, accountId }: From,
  chosen?: Pick<SessionChoice, "accountId" | "view">,
): Promise<void> {
  const project = await projectFor(session);
  if (!project) return;
  // The archive may have been changed since an earlier search, and to take one out twice does no harm.
  const mayBeArchived = session.isArchived || (session.isOld && aboutAgent(session.provider).keeps.includes("archive"));
  if (mayBeArchived) await bridge.invoke("archiveSession", refOf(session), false);
  const { provider, sessionId, title } = session;
  const chat: PastChat = { provider, sessionId, title: title.slice(0, 40) || undefined };
  const account = useView.getState().app?.accounts.find(({ id }) => id === chosen?.accountId);
  const way = { from, view: chosen?.view };
  await (account ? goOnUnder(project, account, chat, way) : goOn(project, { ...chat, accountId }, way));
}

export async function renameSession(session: SavedSession, title: string): Promise<void> {
  await bridge.invoke("renameSession", refOf(session), title);
}

export async function putInArchive(session: SavedSession, archived: boolean): Promise<void> {
  await bridge.invoke("archiveSession", refOf(session), archived);
  showNotice(archived ? t().past.archived : t().past.unarchived);
}

/**
 * `older`: what other agents have done before in the same chat; it goes with it. Returns the numbers of those that have
 * stayed because their agent cannot delete, or nothing if the user does not want it.
 */
export async function deleteSession(session: SavedSession, older: OlderPart[] = []): Promise<string[] | undefined> {
  const { removeTitle, removeText, removeAll } = t().past;
  const title = removeTitle(session.title || t().agents.untitled);
  const agents = [...new Set([...older, session].map(({ provider }) => aboutAgent(provider).name))].join(", ");
  const text = older.length > 0 ? removeAll(older.length + 1, agents) : removeText;
  if (!(await ask({ title, text, action: t().past.remove }))) return undefined;
  const parts = older.map(({ env, provider, sessionId, listed }) =>
    listed ? refOf(listed) : { env, provider, sessionId },
  );
  const left = await bridge.invoke("deleteSession", refOf(session), ...(parts.length > 0 ? [parts] : []));
  if (left.length > 0) showError(new Error(t().past.notAllRemoved(left.map(({ reason }) => reason).join(" "))));
  return left.map(({ sessionId }) => sessionId);
}
