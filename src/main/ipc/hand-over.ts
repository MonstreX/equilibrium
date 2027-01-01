import { accountOf, accountsOf } from "@shared/accounts";
import type { Api, HandOverHow, HandOverTo, PastConversation } from "@shared/api";
import type { ChatPart } from "@shared/session-choice";
import { t } from "@shared/texts";
import type { ChatItem, EnvId, Project, ProviderId, Tab } from "@shared/types";
import { loadParts, savedParts } from "../chat/chain";
import type { Chats } from "../chat/chats";
import { loadSaved } from "../chat/earlier";
import { ASK_FOR_HANDOFF, handoffNote, handoffText, writeHandoff } from "../chat/handoff";
import { withTasks } from "../chat/kept";
import { Looks } from "../chat/looks";
import type { Loaded } from "../chat/past";
import { chainOf, profilesOf } from "../chat/reading";
import { findFolder } from "../env/folders";
import { host } from "../env/host";
import type { Store } from "../store";
import type { Handlers } from "./dispatch";
import type { PicturePlace } from "./pictures";

/** Where a conversation was held; it need not be a project of the app. */
type Place = Pick<Project, "env" | "path" | "accounts">;

interface Doors {
  /** The account a tab of this agent gets for itself; refuses one of another agent. */
  ownAccount(project: Project, provider: ProviderId, wanted: string | undefined): string | undefined;
  open(projectId: string, options: Parameters<Api["openChat"]>[1], draft: string): Promise<Tab>;
  tell(problem: string): void;
}

/** Looks into past conversations and hands them over to other agents. */
export class HandOver {
  /** Conversations that are written about right now. */
  private readonly writing = new Map<string, AbortController>();
  private readonly looks = new Looks();
  private looked?: { lookId: string; env: EnvId; folder: string; sessionId: string };

  constructor(
    private readonly store: Store,
    private readonly chats: Pick<Chats, "provider" | "askSaved">,
    private readonly doors: Doors,
  ) {}

  handlers() {
    return {
      lookInto: (lookId, { env, folder, provider, sessionId, place }) => {
        this.looked = { lookId, env, folder, sessionId };
        return this.looks.into(lookId, () => this.read({ env, path: folder }, provider, sessionId, place));
      },
      lookEarlier: (lookId) => this.looks.earlier(lookId),
      lookAway: (lookId) => this.looks.away(lookId),
      handOver: (past, to, how) => this.unlessStopped(past.sessionId, (signal) => this.handOver(past, to, how, signal)),
      stopHandOver: (sessionId) => this.writing.get(sessionId)?.abort(),
    } satisfies Partial<Handlers>;
  }

  /** A saved conversation, and what other agents have done before it in the same chat. */
  private async read(
    { env, path }: Pick<Project, "env" | "path">,
    provider: ProviderId,
    sessionId: string,
    place?: string,
  ): Promise<Loaded | null> {
    const { state } = this.store;
    const load = (part: ChatPart) => {
      const from = part.sessionId === sessionId ? place : undefined;
      const profiles = profilesOf(state, { env }, part.provider);
      return loadSaved(this.chats.provider(part.provider), env, path, part.sessionId ?? "", profiles, from);
    };
    // Another agent may have been chosen in an open chat, but has got nothing yet.
    const open = state.tabs.flatMap((tab) => (tab.kind === "chat" ? [savedParts(tab)] : []));
    const { before = [], ...start } = chainOf(this.store, sessionId);
    const own = { ...start, provider, sessionId };
    const parts = open.find((all) => all.at(-1)?.sessionId === sessionId) ?? [...before, own];
    if (parts.length < 2) return load(own);
    // The others can be told all the same. The one that goes on may be missing here, but not without a word.
    const loadNoted = async (part: ChatPart) => {
      if (part !== parts.at(-1)) return load(part);
      const nothing = (problem: string): Loaded => ({ items: [], problem });
      return load(part).then(
        (loaded) => loaded ?? nothing(t().conversation.gone),
        (error: Error) => nothing(error.message),
      );
    };
    return loadParts(parts, loadNoted, (id) => state.accounts.find((account) => account.id === id)?.name);
  }

  /** What the window looks at, and where it is from. */
  lookedAt(lookId: string): { items: ChatItem[]; place: PicturePlace } {
    const { env = host.env, folder = "", sessionId = "" } = this.looked?.lookId === lookId ? this.looked : {};
    const before = chainOf(this.store, sessionId).before?.flatMap((part) => part.sessionId ?? []) ?? [];
    return { items: this.looks.itemsOf(lookId), place: { env, path: folder, sessions: [sessionId, ...before] } };
  }

  private async unlessStopped(sessionId: string, work: (signal: AbortSignal) => Promise<Tab>): Promise<Tab> {
    this.writing.get(sessionId)?.abort();
    const own = new AbortController();
    this.writing.set(sessionId, own);
    try {
      return await work(own.signal);
    } finally {
      if (this.writing.get(sessionId) === own) this.writing.delete(sessionId);
    }
  }

  /** The new chat begins with the request to read the file; the user looks at it and sends it. */
  private async handOver(past: PastConversation, to: HandOverTo, how: HandOverHow, signal: AbortSignal): Promise<Tab> {
    const target = this.store.project(to.projectId);
    const source: Place = past.projectId
      ? this.store.project(past.projectId)
      : { env: past.env, path: past.folder, accounts: {} };
    const { provider, accountId } = to;
    // Nothing is written for a chat that would not open.
    if (target.inactive) throw new Error(t().common.projectInactive);
    this.doors.ownAccount(target, provider, accountId);
    const written = await (how.writer ? this.byAgent(source, past, how, signal) : this.byApp(source, past));
    signal.throwIfAborted();
    const about = {
      title: past.title || t().agents.untitled,
      agent: this.chats.provider(past.provider).name,
      folder: source.env === target.env && source.path === target.path ? undefined : source.path,
      focus: how.focus?.trim() || undefined,
    };
    const file = await writeHandoff(target, written(about), signal);
    const title = past.title.slice(0, 40) || undefined;
    return this.doors.open(target.id, { provider, accountId, title }, t().handoff.request(file));
  }

  private async byApp(source: Place, { provider, sessionId, place }: PastConversation) {
    const loaded = await this.read(source, provider, sessionId, place);
    const isEmpty = loaded?.items.every(({ type }) => type === "notice" || type === "agent");
    if (!loaded || (isEmpty && !loaded.summary)) throw new Error(t().handoff.nothing);
    if (loaded.problem) this.doors.tell(loaded.problem);
    // Saved conversations of Codex have no tasks; an open chat knows them.
    const tab = this.store.state.tabs.find((one) => one.kind === "chat" && one.sessionId === sessionId);
    const items = tab?.kind === "chat" ? withTasks(loaded.items, tab) : loaded.items;
    return (about: Parameters<typeof handoffText>[1]) => handoffText({ ...loaded, items }, about);
  }

  private async byAgent(
    source: Place,
    { provider, sessionId, place }: PastConversation,
    { writer, focus }: HandOverHow,
    signal: AbortSignal,
  ) {
    const { state } = this.store;
    const account = writer?.accountId
      ? accountsOf(state, source, provider).find(({ id }) => id === writer.accountId)
      : accountOf(state, source, provider);
    if (writer?.accountId && !account) throw new Error(t().common.otherAgent);
    // The agent works in it, and its own words about a missing folder are hard to understand.
    if ((await findFolder(source.env, source.path)) === "gone") throw new Error(t().handoff.noFolder(source.path));
    await this.chats.provider(provider).sessions.check?.(source.env, sessionId, place, source.path);
    signal.throwIfAborted();
    const saved = { env: source.env, path: source.path, profile: account?.dir ?? null, sessionId };
    const question = ASK_FOR_HANDOFF(focus);
    const { text, unfinished } = await this.chats.askSaved(provider, saved, question, signal, this.doors.tell);
    if (!text.trim()) throw new Error(t().handoff.silent);
    if (unfinished) this.doors.tell(t().handoff.unfinished);
    return (about: Parameters<typeof handoffNote>[1]) => handoffNote(text, about);
  }
}
