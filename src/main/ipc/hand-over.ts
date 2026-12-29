import { accountOf, accountsOf, isOpenIn } from "@shared/accounts";
import type { Api, HandOverHow, HandOverTo, PastConversation } from "@shared/api";
import { t } from "@shared/texts";
import type { Project, ProviderId, Tab } from "@shared/types";
import type { Chats } from "../chat/chats";
import { ASK_FOR_HANDOFF, handoffNote, handoffText, writeHandoff } from "../chat/handoff";
import { withTasks } from "../chat/kept";
import { Looks } from "../chat/looks";
import { findFolder } from "../env/folders";
import type { Store } from "../store";
import type { Handlers } from "./dispatch";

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

  constructor(
    private readonly store: Store,
    private readonly chats: Pick<Chats, "provider" | "askSaved">,
    private readonly doors: Doors,
  ) {}

  handlers() {
    return {
      lookInto: (lookId, { env, folder, provider, sessionId, place }) => {
        const agent = this.chats.provider(provider);
        const profiles = this.profiles({ env }, provider);
        return this.looks.into(lookId, () => agent.load(env, folder, sessionId, profiles, place));
      },
      lookEarlier: (lookId) => this.looks.earlier(lookId),
      lookAway: (lookId) => this.looks.away(lookId),
      handOver: (past, to, how) => this.unlessStopped(past.sessionId, (signal) => this.handOver(past, to, how, signal)),
      stopHandOver: (sessionId) => this.writing.get(sessionId)?.abort(),
    } satisfies Partial<Handlers>;
  }

  /** All that may have gone on with a conversation. */
  private profiles(project: Pick<Project, "env">, provider: ProviderId): (string | null)[] {
    return [...new Set([null, ...accountsOf(this.store.state, project, provider).map(({ dir }) => dir)])];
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
    const agent = this.chats.provider(provider);
    const loaded = await agent.load(source.env, source.path, sessionId, this.profiles(source, provider), place);
    if (!loaded || (loaded.items.length === 0 && !loaded.summary)) throw new Error(t().handoff.nothing);
    if (loaded.problem) this.doors.tell(loaded.problem);
    // Saved conversations of Codex have no tasks; an open chat knows them.
    const tab = this.store.state.tabs.find((one) => isOpenIn(one, sessionId));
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
