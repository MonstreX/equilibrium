import { aboutAgent } from "@shared/agents";
import type { SavedSession, SessionRef } from "@shared/api";
import { t } from "@shared/texts";
import type { EnvId, Project, ProviderId } from "@shared/types";
import { useEffect, useMemo, useState } from "react";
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

export interface Way {
  /** The chat that has asked for the conversation, which takes its place. */
  from?: string;
  /** The account that chat has for itself. */
  accountId?: string;
}

/** Goes on with a conversation, under `underId` or under the usual account. */
export async function openSession(session: SavedSession, { from, accountId }: Way, underId?: string): Promise<void> {
  const project = await projectFor(session);
  if (!project) return;
  // The archive may have been changed since an earlier search, and to take one out twice does no harm.
  const mayBeArchived = session.isArchived || (session.isOld && aboutAgent(session.provider).keeps.includes("archive"));
  if (mayBeArchived) await bridge.invoke("archiveSession", refOf(session), false);
  const { provider, sessionId, title } = session;
  const chat: PastChat = { provider, sessionId, title: title.slice(0, 40) || undefined };
  const account = useView.getState().app?.accounts.find(({ id }) => id === underId);
  await (account ? goOnUnder(project, account, chat, from) : goOn(project, { ...chat, accountId }, from));
}

export async function renameSession(session: SavedSession, title: string): Promise<void> {
  await bridge.invoke("renameSession", refOf(session), title);
}

export async function putInArchive(session: SavedSession, archived: boolean): Promise<void> {
  await bridge.invoke("archiveSession", refOf(session), archived);
  showNotice(archived ? t().past.archived : t().past.unarchived);
}

/** Returns whether it has been deleted. */
export async function deleteSession(session: SavedSession): Promise<boolean> {
  const { removeTitle, removeText } = t().past;
  const title = removeTitle(session.title || t().agents.untitled);
  if (!(await ask({ title, text: removeText, action: t().past.remove }))) return false;
  await bridge.invoke("deleteSession", refOf(session));
  return true;
}
