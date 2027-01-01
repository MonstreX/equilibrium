import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { t } from "@shared/texts";
import { isDue, isNewer, type Release, type UpdatePeriod, type UpdateState } from "@shared/updates";
import { z } from "zod";
import { InstallationError, type Obstacle } from "../env/installation";
import { patiently } from "../patiently";
import { type Placement, RefusedByUser } from "./contract";
import { download } from "./download";
import { type Ask, checkedUrl, Found, newestRelease } from "./release";
import { LOG, PROBLEM, READY } from "./swap";

const SAVED = "updates.json";
/** The start of the app needs the computer for itself. */
const FIRST_MS = 10_000;
const HOUR_MS = 3_600_000;
/** The window is not told of every piece. */
const NOTICEABLE = 0.005;

const Saved = z.object({
  checkedAt: z.number(),
  found: Found.nullable(),
  postponed: z.boolean(),
  /** The version that is being prepared or was: something of it may lie beside the app. */
  prepared: z.string().nullable(),
  /** The app has ended so that this version could get into its place. */
  placing: z.boolean(),
});
type Saved = z.infer<typeof Saved>;

const NOTHING: Saved = { checkedAt: 0, found: null, postponed: false, prepared: null, placing: false };

export interface UpdaterParts {
  /** The version of the app. */
  version: string;
  /** The folder for what an update needs. */
  data: string;
  /** Who tells the newest release. */
  source: string;
  ask: Ask;
  placement(): Promise<Placement | null>;
  tell(state: UpdateState): void;
  /** Other times for tests. */
  times?: { first: number; again: number };
}

/** What has gone wrong, in the language of the user. */
function said(error: unknown): string {
  if (error instanceof InstallationError) return t().update.obstacles[error.obstacle];
  const { code, message } = error as NodeJS.ErrnoException;
  if (code && ["EACCES", "EPERM", "EROFS"].includes(code)) return t().update.notWritable;
  return message;
}

/** What the helper has left, `null` if it has said nothing: it still waits, or it has been ended. */
function readFailure(data: string): string | null {
  try {
    const { obstacle, message } = JSON.parse(readFileSync(join(data, PROBLEM), "utf8"));
    return t().update.obstacles[obstacle as Obstacle] ?? String(message);
  } catch {
    return null;
  }
}

/**
 * Looks for new versions and puts them in place, see ADR-0013. It lives in the process with the window. Only looking
 * happens by itself; everything else needs a click.
 */
export class Updater {
  private saved: Saved;
  private current: UpdateState;
  private period: UpdatePeriod = "never";
  private timers: NodeJS.Timeout[] = [];
  private loading = new AbortController();
  /** The user waits for the answer, so a failure has to be told. */
  private isAsked = false;
  private place: Placement | null = null;
  /** What the last run has left is in order. Tells why its update is not there; empty if nobody waits for one. */
  readonly lastUpdate: Promise<string>;

  constructor(private readonly parts: UpdaterParts) {
    const { version } = parts;
    this.saved = this.read();
    const { prepared, checkedAt, postponed } = this.saved;
    const found = this.saved.found && isNewer(this.saved.found.version, version) ? this.saved.found : null;
    this.current = {
      ...{ step: found ? "available" : "idle", release: found, loaded: 0, problem: null, checkedAt },
      ...{ offered: found !== null && !postponed, updated: prepared === version },
    };
    this.lastUpdate = this.settle();
  }

  /** The last run may have prepared a version that did not get into its place, for example because the computer was switched off. */
  private async settle(): Promise<string> {
    const { prepared, placing } = this.saved;
    const isMissing = prepared !== null && prepared !== this.parts.version;
    // The user may have put a still newer one in place by hand.
    const isAwaited = isMissing && placing && isNewer(prepared, this.parts.version);
    const reason = isAwaited ? readFailure(this.parts.data) : null;
    if (prepared !== null) this.save({ prepared: isMissing ? prepared : null, placing: false });
    await this.tidy(isMissing);
    if (!isMissing) return "";
    const isBack = reason === null && (await this.resume(prepared));
    if (isBack) this.show({ step: "ready" });
    else await this.clear();
    if (!isAwaited) return "";
    return reason ?? (isBack ? t().update.notYet : t().update.notPlaced);
  }

  /** The version is still there and may get into its place at the end of this run. */
  private async resume(version: string): Promise<boolean> {
    try {
      this.place = await this.parts.placement();
      return this.current.release?.version === version && (await this.place?.resume(version)) === true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }

  /** Removes what has been prepared. What cannot be removed now is tried again at the next start. */
  private async clear(): Promise<void> {
    try {
      this.place ??= await this.parts.placement();
      await this.place?.clear();
      this.save({ prepared: null });
    } catch (error) {
      console.error(error);
    }
  }

  get state(): UpdateState {
    return this.current;
  }

  private read(): Saved {
    try {
      return Saved.parse(JSON.parse(readFileSync(join(this.parts.data, SAVED), "utf8")));
    } catch {
      // The first start, or a file that is not understood: the next check writes it anew.
      return NOTHING;
    }
  }

  private save(change: Partial<Saved>): void {
    this.saved = { ...this.saved, ...change };
    const file = join(this.parts.data, SAVED);
    try {
      mkdirSync(this.parts.data, { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(this.saved));
      patiently(() => renameSync(`${file}.tmp`, file));
    } catch (error) {
      // Without it the app only asks again too early.
      console.error(error);
    }
  }

  /** Removes what the last update has left. The helper that has started this app keeps its files until it has ended, soon after. */
  private async tidy(isMissing: boolean): Promise<void> {
    const { data } = this.parts;
    const kept = [SAVED, LOG, ...(isMissing ? [READY] : [])];
    const names = await readdir(data).catch(() => []);
    for (const name of names.filter((one) => !kept.includes(one))) {
      const all = { recursive: true, force: true };
      await rm(join(data, name), all).catch(() => {
        // Nobody waits for that. What is still held after half a minute goes with the next start.
        rm(join(data, name), { ...all, maxRetries: 10, retryDelay: 500 }).catch(() => undefined);
      });
    }
  }

  private show(change: Partial<UpdateState>): void {
    this.current = { ...this.current, ...change };
    this.parts.tell(this.current);
  }

  /** Asks by itself from now on whenever it is time. */
  follow(period: UpdatePeriod): void {
    const isChanged = this.period !== period;
    this.period = period;
    const { first, again } = this.parts.times ?? { first: FIRST_MS, again: HOUR_MS };
    const look = () => {
      if (isDue(this.period, this.saved.checkedAt, Date.now())) void this.check(false);
    };
    // The setting may be changed a year after the last check.
    if (isChanged) this.timers.push(setTimeout(look, first).unref());
    if (this.timers.length === 1) this.timers.push(setInterval(look, again).unref());
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.loading.abort();
  }

  /** `isAsked`: by the user. Otherwise a failure is nobody's business, and the next hour tries again. */
  async check(isAsked = true): Promise<void> {
    this.isAsked ||= isAsked;
    await this.lastUpdate;
    const before = this.current.step;
    if (["checking", "loading", "placing", "ready"].includes(before)) return;
    this.show({ step: "checking", problem: null });
    const { ask, source, version } = this.parts;
    try {
      this.place = await this.parts.placement();
      const release = await newestRelease(ask, source, version, this.place?.takes ?? null);
      const checkedAt = Date.now();
      this.save({ checkedAt, found: release, postponed: false });
      this.show({ step: release ? "available" : "current", release, offered: release !== null, checkedAt });
    } catch (error) {
      this.show({ step: before, problem: this.isAsked ? said(error) : null });
    } finally {
      this.isAsked = false;
    }
  }

  /** The next check offers it again. */
  postpone(): void {
    this.save({ postponed: true });
    this.show({ offered: false, problem: null });
  }

  /** Downloads the new version and does all that can be done before the restart. */
  async load(): Promise<void> {
    await this.lastUpdate;
    const { release, step } = this.current;
    if (step !== "available" || !release?.file) return;
    this.loading = new AbortController();
    this.show({ step: "loading", loaded: 0, problem: null, offered: true });
    this.save({ prepared: release.version, postponed: false });
    try {
      await this.fetchAndPlace(release, release.file, this.loading.signal);
      this.show({ step: "ready" });
    } catch (error) {
      await this.clear();
      const isOwnWish = this.loading.signal.aborted || error instanceof RefusedByUser;
      this.show({ step: "available", problem: isOwnWish ? null : said(error) });
    }
  }

  private async fetchAndPlace(
    release: Release,
    file: NonNullable<Release["file"]>,
    signal: AbortSignal,
  ): Promise<void> {
    const { ask, source, data } = this.parts;
    this.place ??= await this.parts.placement();
    if (!this.place) throw new Error(t().update.notWritable);
    // Another copy of the app with the same data may have found it.
    if (file.for !== this.place.takes) throw new Error(t().update.otherCopy);
    mkdirSync(data, { recursive: true });
    await this.place.prepare(file);
    const archive = join(data, file.name);
    const progress = (loaded: number) => {
      if (loaded - this.current.loaded >= NOTICEABLE || loaded === 1) this.show({ loaded });
    };
    try {
      const checked = { ...file, url: checkedUrl(file.url, source) };
      await download(ask, checked, archive, { signal, progress });
      signal.throwIfAborted();
      this.show({ step: "placing" });
      await this.place.place(archive, release.version);
    } finally {
      // Another program may look into it just now; then the next start removes it.
      await rm(archive, { force: true, maxRetries: 5 }).catch(console.error);
    }
  }

  /** Gives up the download. */
  cancel(): void {
    if (this.current.step === "loading") this.loading.abort();
  }

  /**
   * The app ends, and `starts` says whether it comes back. A version that is ready gets into its place now. Returns
   * whether the app has to start itself again.
   */
  async finish(starts: boolean): Promise<boolean> {
    await this.lastUpdate;
    this.stop();
    if (this.current.step !== "ready" || !this.place) return starts;
    this.save({ placing: true });
    try {
      return await this.place.finish(starts);
    } catch (error) {
      const message = t().update.noHelper((error as Error).message);
      writeFileSync(join(this.parts.data, PROBLEM), JSON.stringify({ message }));
      return starts;
    }
  }
}
