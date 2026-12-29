import { mkdirSync, watch } from "node:fs";
import { mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { accountFor, shellEnv } from "@shared/accounts";
import { agentsWithAccounts } from "@shared/agents";
import { distroOf, isWindows } from "@shared/env";
import type { EnvId, ProviderId, TerminalTab } from "@shared/types";
import type { Store } from "../store";
import type { LimitReader, Usage } from "./limits";
import { profileFolder } from "./profiles";

/** In the folder of a tab, see `resources/shell`: the last status an agent has told. */
export const STATUS = "status.json";
/** The agent writes the file in several steps. */
const SETTLE_MS = 200;

export interface Status {
  sessionId: string;
  context?: number;
  usage: Usage;
}

/** How an agent in a terminal tells its conversation, context and limits. */
export interface StatusTeller {
  provider: ProviderId;
  /** What it has written into `STATUS`, or nothing if that is not whole or of another agent. */
  parse(bytes: Buffer): Status | null;
  /** Writes what makes it tell into the folder of the tab. `place` is the folder the shell is in. */
  prepare(tab: { env: EnvId; folder: string; profile: string | null; place: string | undefined }): Promise<void>;
}

/**
 * A file is empty for a moment while it is written. A shell that starts an agent just then would take the main account,
 * so a file that already says the same only gets a new time: `ade.bash` compares it with that of the user's settings.
 */
export async function renewFile(file: string, content: string): Promise<void> {
  const before = await readFile(file, "utf8").catch(() => undefined);
  if (before !== content) return writeFile(file, content);
  const now = new Date();
  await utimes(file, now, now);
}

/** Folders the shells of the tabs share with the app, and what the agents tell through them. */
export class TabFolders {
  /** The last conversation and limits of every tab. */
  private readonly told = new Map<string, { sessionId: string; usage: string }>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** The files of a tab belong together, so they are written one time after another. */
  private readonly writing = new Map<string, Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly runDir: string,
    private readonly limits: Pick<LimitReader, "accept">,
    /** The agent in the tab, with the account it was started under: its last words may come after its end. */
    private readonly running: (tabId: string) => { accountId?: string } | undefined,
    private readonly tellers: StatusTeller[],
  ) {}

  /** Follows the files, and removes those of the tabs that are gone. */
  async watch(): Promise<void> {
    mkdirSync(this.runDir, { recursive: true });
    watch(this.runDir, { recursive: true }, (_event, name) => {
      const [tabId, env, file] = name?.split(sep) ?? [];
      if (file !== STATUS) return;
      clearTimeout(this.timers.get(tabId));
      const read = () => this.read(tabId, env).catch((error: Error) => console.error(error.message));
      this.timers.set(tabId, setTimeout(read, SETTLE_MS));
    }).on("error", (error) => console.error(`The status of the agents is not followed: ${error.message}`));
    const old = await readdir(this.runDir);
    const { tabs } = this.store.state;
    await Promise.all(old.filter((name) => !tabs.some(({ id }) => id === name)).map((name) => this.remove(name)));
  }

  /** A program that is just ending may still hold the folder; then the next start of the app removes it. */
  async remove(tabId: string): Promise<void> {
    this.told.delete(tabId);
    this.writing.delete(tabId);
    await rm(join(this.runDir, tabId), { recursive: true, force: true }).catch(() => undefined);
  }

  /** Tells the shell scripts how an agent typed in the tab has to start. `place` is a folder in the tab's own system. */
  prepare(tab: TerminalTab, place = tab.cwd): Promise<void> {
    const before = this.writing.get(tab.id) ?? Promise.resolve();
    const written = before.catch(() => undefined).then(() => this.write(tab, place));
    this.writing.set(tab.id, written);
    return written;
  }

  /** The shell is in another folder, or an agent has ended: the user's own status line may be another one now. */
  follow(tabId: string): void {
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    if (tab?.kind !== "terminal" || isWindows(shellEnv(tab.shell))) return;
    this.prepare(tab).catch((error: Error) => console.error(error.message));
  }

  private async write(tab: TerminalTab, place: string | undefined): Promise<void> {
    const env = shellEnv(tab.shell);
    const dirOf = (provider: ProviderId) => accountFor(this.store.state, tab, provider)?.dir ?? null;
    const folder = join(this.runDir, tab.id, distroOf(env) ?? env);
    await mkdir(folder, { recursive: true });
    const write = async (provider: ProviderId) =>
      renewFile(join(folder, provider), await profileFolder(env, provider, dirOf(provider)));
    await Promise.all(agentsWithAccounts().map(write));
    const told = this.tellers.map((one) => one.prepare({ env, folder, profile: dirOf(one.provider), place }));
    await Promise.all(told);
  }

  private async read(tabId: string, env: string): Promise<void> {
    this.timers.delete(tabId);
    const bytes = await readFile(join(this.runDir, tabId, env, STATUS));
    const status = this.tellers.map((one) => one.parse(bytes)).find((one) => one !== null);
    const tab = this.store.state.tabs.find(({ id }) => id === tabId);
    const agent = this.running(tabId);
    if (!status || tab?.kind !== "terminal" || !agent) return;
    const { sessionId, usage } = status;
    const before = this.told.get(tabId);
    const told = { sessionId, usage: `${agent.accountId} ${JSON.stringify(usage)}` };
    this.told.set(tabId, told);
    // Until its first answer the agent does not know the context, neither of a new conversation nor of an old one.
    const context = status.context ?? (before && before.sessionId !== sessionId ? undefined : tab.context);
    if (context !== tab.context) this.store.update(() => (tab.context = context));
    // The agent repeats its numbers with every change, and another one may have told newer ones.
    const account = this.store.state.accounts.find(({ id }) => id === agent.accountId);
    if (account && Object.keys(usage).length > 0 && before?.usage !== told.usage) this.limits.accept(account, usage);
  }
}
