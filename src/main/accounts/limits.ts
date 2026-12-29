import type { Account, Limits } from "@shared/types";
import type { Store } from "../store";

const FRESH_MS = 5 * 60_000;

export type Usage = Pick<Limits, "fiveHour" | "weekly">;

/** Keeps the last known limits of the accounts. Every reading starts the agent, so it is done rarely. */
export class LimitReader {
  private readonly reading = new Map<string, Promise<void>>();
  private readonly tried = new Map<string, number>();

  constructor(
    private readonly store: Store,
    private readonly read: (account: Account) => Promise<Usage>,
  ) {}

  /** Reads limits older than five minutes, with `force` any. Fails with the first error after all have ended. */
  async refresh(accountIds: string[], force = false): Promise<void> {
    const results = await Promise.allSettled(accountIds.map((id) => this.refreshOne(id, force)));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }

  /** Limits an agent has told by itself during its work. */
  accept(account: Account, usage: Usage): void {
    this.tried.set(account.id, Date.now());
    const told = Object.fromEntries(Object.entries(usage).filter(([, window]) => window));
    this.save(account, { ...this.store.state.limits[account.id], ...told });
  }

  private async refreshOne(id: string, force: boolean): Promise<void> {
    const running = this.reading.get(id);
    if (running) return running;
    // The numbers of the last run of the app may still be fresh.
    const last = this.tried.get(id) ?? this.store.state.limits[id]?.updatedAt ?? 0;
    if (!force && Date.now() - last < FRESH_MS) return;
    this.tried.set(id, Date.now());
    const reading = this.update(this.store.account(id)).finally(() => this.reading.delete(id));
    this.reading.set(id, reading);
    return reading;
  }

  private async update(account: Account): Promise<void> {
    this.save(account, await this.read(account));
  }

  private save(account: Account, usage: Usage): void {
    this.store.update((state) => {
      // The account may have been removed meanwhile.
      if (!state.accounts.includes(account)) return;
      state.limits[account.id] = { ...usage, accountId: account.id, updatedAt: Date.now() };
    });
  }
}
