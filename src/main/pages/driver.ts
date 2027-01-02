import { type Command, isHistory, type Order, type Report } from "../browser/orders";
import { Actions, NoAnswer } from "./actions";
import { endProcess } from "./leaving";
import type { MessageBox, Page } from "./page";
import { Steps, StrangeSite } from "./steps";

const CRASHED = "The page has crashed. Open it again.";
const NOTHING_CAME = "The page before has crashed, and no other one has come in its place.";

/** An order that opens an address. Until its page is there, no other page matters to it. */
interface Opening {
  /** Whether the page may still come. */
  mayCome: () => boolean;
  /** The page before has crashed since the order was given. */
  crashed: boolean;
}

/** How the tab is used apart from the order that is being done. */
export interface Use {
  /** An agent works with it. */
  driven: boolean;
  /** The user sees it. */
  shown: boolean;
  /** The user chooses elements of it, which needs the protocol, too. */
  picked?: boolean;
}

/** Does the orders for a page one after another, and leaves it to the user when no agent needs it. */
export class Driver {
  private readonly steps: Steps;
  private readonly actions: Actions;
  private notes: { site: string | null | undefined; text: string }[] = [];
  private readonly openings = new Map<string, Opening>();
  /** The page is ended on purpose, so that another one can take its place. */
  private replacing = false;
  /** The page has been freed from what an agent left there. Another address would not open before that. */
  freed: Promise<void> = Promise.resolve();

  constructor(
    readonly page: Page,
    private readonly use: () => Use,
  ) {
    this.steps = new Steps(page);
    this.actions = new Actions(this.steps);
    const { contents } = page;
    const { queue } = this.steps;
    contents.on("render-process-gone", () => {
      if (this.replacing) return;
      for (const opening of this.openings.values()) opening.crashed = true;
      queue.cancelAll(new Error(CRASHED), (id) => this.openings.get(id)?.mayCome() ?? false);
    });
    contents.once("destroyed", () => queue.cancelAll(new Error("This browser tab is closed.")));
  }

  /** A cancelled order ends at once with an error. */
  async perform({ id, command, sites }: Omit<Order, "tabId">): Promise<Report> {
    let ended = false;
    const opening: Opening = { mayCome: () => true, crashed: false };
    if (command.do === "open" && !isHistory(command.url)) this.openings.set(id, opening);
    try {
      const report = await this.steps.queue.run(id, () => {
        this.steps.sites = sites;
        return this.work(command, opening);
      });
      ended = true;
      return report;
    } finally {
      this.openings.delete(id);
      this.settle(!ended).catch((error: Error) => console.error(`A page of the browser: ${error.message}`));
    }
  }

  cancel(id: string): void {
    this.steps.queue.cancel(id, new Error("The agent does not wait for this action any more."));
  }

  /** The page belongs to the user alone again, with its real size. */
  end(): Promise<void> {
    const { page, steps } = this;
    steps.queue.cancelAll(new Error("The user has taken the page back."));
    page.emulated = null;
    return this.free(() => this.letGo());
  }

  /**
   * Leaves the page as its use demands, between the orders and after the last one. `cancelled`: a page that hangs is
   * a likely reason, and the next order would wait for it in vain as well.
   */
  settle(cancelled = false): Promise<void> {
    const { page } = this;
    if (cancelled) {
      this.free(async () => {
        if (this.attached && !page.contents.isCrashed() && !(await this.steps.unstick())) await this.stop();
      });
    }
    const work = () => this.adapt();
    // While an agent works this may take long, and nothing is being freed.
    return this.use().driven ? this.steps.queue.after(work) : this.free(work);
  }

  private async adapt(): Promise<void> {
    const { driven, shown, picked } = this.use();
    if (!this.attached || picked) return;
    // The size of another screen holds only as long as the protocol does.
    if (!driven && !this.page.emulated) return this.letGo();
    this.page.contents.backgroundThrottling = !driven;
    await this.steps.focus(driven && !shown);
  }

  /** Keeps a page of another size inside of its place. */
  async fit(): Promise<void> {
    if (this.attached) await this.actions.fit();
  }

  /**
   * The answer to a message box if the user cannot give it: it would stop the page and the agent with it. `undefined`
   * leaves it to the user.
   */
  answer({ type, text, site }: MessageBox): boolean | undefined {
    if (!this.actsAlone()) return undefined;
    const accept = type === "alert";
    this.note(
      site,
      `The page showed a message box (${type}): ${text}. It was ${accept ? "accepted" : "refused"}.` +
        (accept ? "" : " To answer otherwise replace the function first, for example `window.confirm = () => true`."),
    );
    return accept;
  }

  /** Whether a page with unsaved input may be left; `undefined` leaves it to the user. */
  leaves(): boolean | undefined {
    if (!this.actsAlone()) return undefined;
    this.note(this.page.site, "The page has warned that unsaved input would be lost; it was left all the same.");
    return true;
  }

  private get attached(): boolean {
    const { contents } = this.page;
    return !contents.isDestroyed() && contents.debugger.isAttached();
  }

  /** An agent is acting, or it is between two actions on a page nobody looks at. */
  private actsAlone(): boolean {
    const { driven, shown } = this.use();
    return this.steps.queue.busy || (driven && !shown);
  }

  private note(site: string | null | undefined, text: string): void {
    this.notes.push({ site, text });
  }

  private async work(command: Command, opening: Opening): Promise<Report> {
    const { page, steps } = this;
    // A page on its way has no site yet.
    if (steps.sites) await steps.loaded();
    try {
      steps.admit(page.site);
      if (command.do === "look") return { site: page.site, about: "" };
      await this.begin(command);
      // It may have gone on meanwhile.
      steps.admit(page.site);
      const answer = await this.actions.act(command, (mayCome) => {
        opening.mayCome = mayCome;
      });
      const lost = opening.crashed && page.contents.getURL() === "about:blank" ? [NOTHING_CAME] : [];
      return { answer, site: page.site, about: [...this.takeNotes(), ...lost, this.where()].join("\n") };
    } catch (error) {
      // Whoever has cancelled the order knows the reason, and nobody is left to read the report.
      steps.queue.check();
      if (error instanceof StrangeSite) return { site: page.site, about: "", needs: error.site };
      const site = error instanceof NoAnswer ? null : page.site;
      return { failure: (error as Error).message, site, about: "" };
    }
  }

  /** The page is drawn and has the focus even when the user looks elsewhere. */
  private async begin(command: Command): Promise<void> {
    const { page, steps } = this;
    const { contents } = page;
    if (contents.isCrashed()) await this.revive(command);
    // Nothing answers in a tab where no page has been opened yet.
    if (!contents.getURL() && !page.loading) await steps.queue.step(contents.loadURL("about:blank"));
    steps.queue.check();
    contents.backgroundThrottling = false;
    if (!this.attached) contents.debugger.attach("1.3");
    // A page that hangs cannot even be left.
    if (command.do === "open" && !(await steps.queue.step(steps.unstick()))) {
      await this.stop();
      await this.revive(command);
    }
    await steps.focus(true);
    await steps.wake();
    // Only an order that opens an address is still wanted then.
    if (contents.isCrashed()) await this.begin(command);
  }

  private free(work: () => Promise<void>): Promise<void> {
    const done = this.steps.queue.after(work);
    this.freed = done.catch(() => undefined);
    return done;
  }

  /** What hangs is ended together with its process: nothing else would let the next page in. */
  private async stop(): Promise<void> {
    this.replacing = true;
    try {
      await this.steps.queue.step(endProcess(this.page.contents));
    } finally {
      this.replacing = false;
    }
  }

  /** Only opening something brings a crashed page back. */
  private async revive(command: Command): Promise<void> {
    if (command.do !== "open") throw new Error(CRASHED);
    if (isHistory(command.url)) this.page.go("reload");
    else await this.steps.queue.step(this.page.contents.loadURL("about:blank"));
    await this.steps.settled();
  }

  private async letGo(): Promise<void> {
    if (!this.attached) return;
    // Without the protocol nobody could end a script of the agent any more.
    if (!this.page.contents.isCrashed()) await this.steps.unstick();
    this.notes = [];
    if (!this.attached) return;
    this.page.contents.debugger.detach();
    this.page.contents.backgroundThrottling = true;
  }

  /** What has happened besides the answer, but nothing of a site the agent may not know about. */
  private takeNotes(): string[] {
    const { notes, page } = this;
    this.notes = [];
    return notes.filter(({ site }) => site === null || site === page.site).map(({ text }) => text);
  }

  private where(): string {
    const { url, title, error, loading } = this.page.state();
    return [
      ...(error ? [`The page did not load: ${error}`] : []),
      ...(loading ? ["The page is still loading."] : []),
      ...[`URL: ${url || "about:blank"}`, `Title: ${title}`],
    ].join("\n");
  }
}
