import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { pageUrl, siteOf } from "@shared/sites";
import { until } from "@shared/waits";
import type { Store } from "../store";
import type { Control } from "./control";
import { type Command, isHistory, type Report } from "./orders";
import type { Remote } from "./remote";
import { createServer } from "./tools";

/** A page may go to another site just after the user has allowed the one before, or have several in its frames. */
const SITES_IN_A_ROW = 10;

/** Work with the same name goes one after another. */
class Lines {
  private readonly last = new Map<string, Promise<unknown>>();

  add<T>(name: string, work: () => Promise<T>): Promise<T> {
    const done = (this.last.get(name) ?? Promise.resolve()).then(work);
    this.last.set(
      name,
      done.catch(() => undefined),
    );
    return done;
  }
}

/** Joins the agents with the pages: whose turn it is, which page is meant and whether its site is allowed. */
export class BrowserAgents {
  /** Every call of an agent builds on the one before. */
  private readonly calls = new Lines();
  /** The agents of a project work with the same page, but none of them waits for a question to another one. */
  private readonly actions = new Lines();

  constructor(
    private readonly store: Store,
    private readonly remote: Pick<Remote, "ask">,
    private readonly control: Control,
    /** The browser tab an agent of the project works with; opens one if there is none. */
    private readonly tabFor: (projectId: string) => string,
  ) {}

  /** The tools for the agent that runs in this tab. */
  server(agentId: string): McpServer {
    return createServer((command, call) =>
      this.calls.add(agentId, async () => {
        this.control.acts(agentId, true);
        try {
          return await this.act(agentId, command, call);
        } finally {
          this.control.acts(agentId, false);
        }
      }),
    );
  }

  private async act(agentId: string, command: Command, call: AbortSignal): Promise<Report> {
    if (!this.store.state.settings.agentBrowser) {
      throw new Error("The user has turned the browser off for agents in the settings of the app.");
    }
    const { projectId } = this.store.tab(agentId);
    // The agent is being ended.
    if (this.store.project(projectId).inactive) throw new Error("The user has put this project aside.");
    const signal = AbortSignal.any([this.control.signal(agentId), call]);
    signal.throwIfAborted();
    const report =
      command.do === "open" && !isHistory(command.url)
        ? await this.open(agentId, projectId, pageUrl(command.url), signal)
        : await this.onSite(agentId, projectId, command, signal);
    // The action may have led to another site; what is there belongs to the user until it is allowed.
    await this.control.allow(agentId, report.site, signal);
    if (report.failure !== undefined) throw new Error(report.failure);
    return report;
  }

  private async open(agentId: string, projectId: string, url: string, signal: AbortSignal): Promise<Report> {
    await this.control.allow(agentId, siteOf(url), signal);
    return this.perform(agentId, projectId, this.tabFor(projectId), { do: "open", url }, signal);
  }

  /** Acts on the page that is open already, once its site is allowed, and those in the frames the action touches. */
  private async onSite(agentId: string, projectId: string, command: Command, signal: AbortSignal): Promise<Report> {
    const tabId = this.tabFor(projectId);
    const look: Command = { do: "look" };
    let { needs } = await until(signal, this.remote.ask({ tabId, command: look, sites: this.sites(agentId) }, signal));
    for (let tries = 0; tries < SITES_IN_A_ROW; tries++) {
      await this.control.allow(agentId, needs ?? null, signal);
      const report = await this.perform(agentId, projectId, tabId, command, signal, this.sites(agentId));
      if (report.needs === undefined) return report;
      needs = report.needs;
    }
    throw new Error("The page goes from one site to another; nothing has been done.");
  }

  private sites(agentId: string): string[] {
    return this.control.sites(agentId);
  }

  private perform(
    agentId: string,
    projectId: string,
    tabId: string,
    command: Command,
    signal: AbortSignal,
    sites?: string[],
  ): Promise<Report> {
    const action = this.actions.add(projectId, async () => {
      signal.throwIfAborted();
      this.control.begin(agentId, tabId);
      return until(signal, this.remote.ask({ tabId, command, sites }, signal));
    });
    // Also while another agent is still at work with the page.
    return until(signal, action);
  }
}
