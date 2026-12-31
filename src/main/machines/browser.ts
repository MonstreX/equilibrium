import type { BrowserAgentsState, SiteRequest } from "@shared/api";
import { z } from "zod";
import type { Command, Order, Outcome } from "../browser/orders";
import { good, id, text } from "./forms";

const place = z.number().min(-100_000).max(100_000);
const target = z.object({ ref: z.number().int().optional(), x: place.optional(), y: place.optional() });
/** A page with more than that would take the memory of this computer. */
const side = z.number().int().min(200).max(4000);
const long = z.string().max(1024 * 1024);

/** What an agent on a server may do in a page, see `orders.ts`. */
const command = z.discriminatedUnion("do", [
  z.object({ do: z.literal("look") }),
  z.object({ do: z.literal("open"), url: long }),
  z.object({ do: z.literal("read") }),
  z.object({ do: z.literal("screenshot") }),
  z.object({
    do: z.literal("click"),
    target,
    times: z.number().int().min(1).max(3),
    button: z.enum(["left", "right"]),
  }),
  z.object({
    do: z.literal("type"),
    text: long,
    ref: z.number().int().optional(),
    replace: z.boolean().optional(),
    submit: z.boolean().optional(),
  }),
  z.object({ do: z.literal("press"), key: text }),
  z.object({ do: z.literal("scroll"), target, right: place, down: place }),
  z.object({ do: z.literal("evaluate"), code: long }),
  z.object({ do: z.literal("log"), kind: z.enum(["console", "requests"]) }),
  z.object({ do: z.literal("resize"), size: z.object({ width: side, height: side }).nullable() }),
]) satisfies z.ZodType<Command>;

const order = z.object({
  id,
  tabId: id,
  command,
  sites: z.array(text).max(1000).optional(),
}) satisfies z.ZodType<Order>;

const request = z.object({ id, projectId: id, site: text, agent: text }) satisfies z.ZodType<SiteRequest>;
const agents = z.object({ driven: z.array(id).max(1000), requests: z.array(z.unknown()).max(1000) });

export interface BrowserParts {
  /** The server a tab or a project is on. */
  ofTab(tabId: string): string | undefined;
  ofProject(projectId: string): string | undefined;
  /** Something for the core on the server that is no call of the page. */
  tell(machineId: string, method: string, ...args: unknown[]): void;
  /** The pages, which are here. */
  perform(order: Order): unknown;
  cancel(orderId: string): void;
  release(tabId: string): void;
  /** `all` is to be asked again. */
  changed(): void;
}

/** The agents of the servers and the built-in browser. Each may use only the tabs of its own server (ADR-0015). */
export class MachineBrowser {
  /** Orders that are not done yet, and whose they are. */
  private readonly orders = new Map<string, string>();
  private readonly agents = new Map<string, BrowserAgentsState>();

  constructor(private readonly parts: BrowserParts) {}

  /** Whether the event was one of the browser. */
  receive(machineId: string, event: string, payload: unknown): boolean {
    switch (event) {
      case "browserOrder":
        this.order(machineId, payload);
        return true;
      case "browserCancel": {
        const orderId = z.object({ id }).safeParse(payload).data?.id;
        if (orderId !== undefined && this.orders.get(orderId) === machineId) this.parts.cancel(orderId);
        return true;
      }
      case "browserRelease": {
        const tabId = z.object({ tabId: id }).safeParse(payload).data?.tabId;
        if (tabId !== undefined && this.parts.ofTab(tabId) === machineId) this.parts.release(tabId);
        return true;
      }
      case "browserAgents":
        this.told(machineId, payload);
        return true;
      default:
        return false;
    }
  }

  /** What the agents of a server do now, as its core has told it. */
  told(machineId: string, payload: unknown): void {
    const read = agents.safeParse(payload).data;
    if (!read) return;
    this.agents.set(machineId, {
      driven: read.driven.filter((tabId) => this.parts.ofTab(tabId) === machineId),
      requests: good(request, read.requests).filter(({ projectId }) => this.parts.ofProject(projectId) === machineId),
    });
    this.parts.changed();
  }

  /** Its connection has ended, and nobody there waits for an answer any more. */
  lost(machineId: string): void {
    for (const [orderId, owner] of this.orders) if (owner === machineId) this.parts.cancel(orderId);
    if (this.agents.delete(machineId)) this.parts.changed();
  }

  /** With those of this computer. */
  all(own: BrowserAgentsState): BrowserAgentsState {
    const everybody = [own, ...this.agents.values()];
    return {
      driven: everybody.flatMap(({ driven }) => driven),
      requests: everybody.flatMap(({ requests }) => requests),
    };
  }

  /** The server whose agent has asked for a site. */
  whoAsks(requestId: unknown): string | undefined {
    return [...this.agents].find(([, { requests }]) => requests.some((one) => one.id === requestId))?.[0];
  }

  /** The end of an order; `false` if it was one of this computer. */
  done(orderId: string, outcome: Outcome): boolean {
    const machineId = this.orders.get(orderId);
    if (machineId === undefined) return false;
    this.orders.delete(orderId);
    this.parts.tell(machineId, "browserDone", orderId, outcome);
    return true;
  }

  private order(machineId: string, payload: unknown): void {
    const read = order.safeParse(payload).data;
    if (read && !this.orders.has(read.id) && this.parts.ofTab(read.tabId) === machineId) {
      this.orders.set(read.id, machineId);
      this.parts.perform(read);
      return;
    }
    // The agent would wait for the answer.
    const orderId = z.object({ id }).safeParse(payload).data?.id;
    const problem = "The app did not take this action: the tab is not there, or the action is not known.";
    if (orderId !== undefined) this.parts.tell(machineId, "browserDone", orderId, { problem });
  }
}
