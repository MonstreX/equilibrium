import type { Api, BrowserState } from "@shared/api";
import { APP_NAME } from "@shared/name";
import { t } from "@shared/texts";
import type { AppState } from "@shared/types";
import { type BrowserWindow, dialog } from "electron";
import type { Order, Outcome, Report } from "../browser/orders";
import { Driver } from "./driver";
import type { Page, PageEvents } from "./page";
import { Pages, type Through } from "./pages";
import { Picking } from "./picking";

export interface PagesDeskEvents {
  state(state: BrowserState): void;
  /** The core keeps the address and the name of the tab. */
  at(tabId: string, url: string, title: string): void;
  opens(tabId: string, url: string): void;
  done(orderId: string, outcome: Outcome): void;
  /** How the pages of a project get to their sites. */
  through(projectId: string): Through;
  /** The key for the settings of the app was pressed in a page. */
  settings(): void;
}

type PageCalls = {
  [K in keyof Api]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>>;
};

type PageCall = "browserLayout" | "browserNavigate" | "browserAction" | "browserState" | "browserShot";
type PickCall = Extract<keyof Api, `browserPick${string}`>;

/** The built-in browser in the process with the window: for the interface and for the agents, which are in the core. */
export class PagesDesk {
  private readonly pages: Pages;
  private readonly drivers = new WeakMap<Page, Driver>();
  /** Who does the orders that are not done yet. */
  private readonly orders = new Map<string, Driver>();
  /** Pages in which the user chooses elements. */
  private readonly picks = new Map<string, Picking>();
  /** Tabs with an agent at work, as the core has told it. */
  private driven = new Set<string>();

  constructor(
    private readonly window: () => BrowserWindow | undefined,
    private readonly events: PagesDeskEvents,
  ) {
    this.pages = new Pages(
      window,
      (tabId) => this.eventsOf(tabId),
      (projectId) => events.through(projectId),
    );
  }

  follow(state: AppState): void {
    this.pages.follow(state);
  }

  /** Keeps the pages in their places while the window changes. */
  watch(window: BrowserWindow): void {
    const place = () => {
      this.pages.placeAll();
      for (const tabId of this.driven) this.settle(tabId);
    };
    window.on("minimize", place);
    window.on("restore", place);
    window.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument) return;
      for (const tabId of [...this.picks.keys()]) this.endPick(tabId);
      this.pages.hide();
    });
    // The pages are children of the window and must not end with it before their time.
    window.on("close", () => this.pages.hide());
    window.on("closed", () => this.pages.dispose());
  }

  /** Does what an agent wants and tells the core how it went. */
  async perform(order: Order): Promise<void> {
    const outcome = await this.run(order).then(
      (report): Outcome => ({ report }),
      (error: Error): Outcome => ({ problem: error.message }),
    );
    this.orders.delete(order.id);
    this.events.done(order.id, outcome);
  }

  /** The agent does not wait for this order any more. */
  cancel(orderId: string): void {
    this.orders.get(orderId)?.cancel(orderId);
  }

  /** A page belongs to the user again as soon as no agent uses it. */
  drivenNow(tabIds: string[]): void {
    const before = this.driven;
    this.driven = new Set(tabIds);
    for (const tabId of before) if (!this.driven.has(tabId)) this.settle(tabId);
  }

  /** The core has failed, and with it the agents: nobody else would end what they have begun. */
  coreLost(): void {
    for (const id of [...this.orders.keys()]) this.cancel(id);
    this.drivenNow([]);
  }

  /** The user has taken the page back or wants to see its real size. */
  release(tabId: string): void {
    this.endPick(tabId);
    this.leaveBehind(this.opened(tabId)?.end());
    this.changed(tabId);
  }

  handlers(): Pick<PageCalls, PageCall | PickCall> {
    const { pages } = this;
    return {
      ...this.pickHandlers(),
      browserLayout: async (tabId, rect) => {
        // The window tells about a tab once more when it has just been closed or its project put aside.
        if (!pages.tab(tabId)) return;
        pages.layout(tabId, rect);
        this.settle(tabId);
        if (rect) await this.opened(tabId)?.fit();
      },
      browserNavigate: async (tabId, url) => {
        await this.opened(tabId)?.freed;
        const page = pages.opened(tabId);
        if (page) page.leave({ address: url });
        else pages.page(tabId, url);
      },
      browserAction: async (tabId, action) => {
        if (action === "devtools") return pages.page(tabId).toggleDevTools();
        if (action === "realSize") return this.release(tabId);
        await this.opened(tabId)?.freed;
        pages.page(tabId).leave(action);
      },
      browserState: (tabId) => this.state(tabId),
      browserShot: async (tabId) => {
        const picture = await pages.opened(tabId)?.shot();
        if (!picture) throw new Error(t().picking.noPicture);
        return picture;
      },
    };
  }

  private pickHandlers(): Pick<PageCalls, PickCall> {
    const pick = (tabId: string) => {
      const one = this.picks.get(tabId);
      if (!one) throw new Error(t().picking.gone);
      return one;
    };
    return {
      browserPick: async (tabId) => {
        this.endPick(tabId);
        await this.opened(tabId)?.freed;
        const page = this.pages.opened(tabId);
        if (!page || page.contents.isCrashed()) throw new Error(t().picking.gone);
        if (this.driven.has(tabId)) throw new Error(t().picking.driven);
        const one = new Picking(page, () => this.endPick(tabId));
        this.picks.set(tabId, one);
        try {
          return await one.begin();
        } catch (error) {
          if (this.picks.get(tabId) === one) this.endPick(tabId);
          throw error;
        }
      },
      browserPickAt: (tabId, x, y) => pick(tabId).at({ x, y }),
      browserPickScroll: (tabId, x, y, right, down) => pick(tabId).scroll({ x, y }, right, down),
      browserPickTake: (tabId, element) => pick(tabId).take(element),
      browserPickEnd: (tabId) => this.endPick(tabId),
    };
  }

  /** `driven`: an agent needs the page, and the protocol with it. */
  private endPick(tabId: string, driven = false): void {
    const one = this.picks.get(tabId);
    if (!one) return;
    this.picks.delete(tabId);
    one.end(driven);
    if (!driven) this.settle(tabId);
  }

  private eventsOf(tabId: string): PageEvents {
    return {
      changed: () => this.changed(tabId),
      opens: (url) => this.events.opens(tabId, url),
      settings: () => this.events.settings(),
      answer: (box) => this.opened(tabId)?.answer(box),
      leaves: () => this.opened(tabId)?.leaves() ?? this.askToLeave(tabId),
    };
  }

  /** The answer has to be there at once: the page is about to be left. A page nobody sees stays as it is. */
  private askToLeave(tabId: string): boolean {
    const window = this.window();
    if (!window || !this.pages.isShown(tabId)) return false;
    const { leave, leaveText, leaveAction, stay } = t().browser;
    const options = { type: "question" as const, title: APP_NAME, message: leave, detail: leaveText, cancelId: 1 };
    return dialog.showMessageBoxSync(window, { ...options, buttons: [leaveAction, stay] }) === 0;
  }

  private async run(order: Order): Promise<Report> {
    const driver = this.driver(order.tabId);
    this.orders.set(order.id, driver);
    // The core tells it only once, and this process may have been started later.
    if (order.command.do !== "look") {
      this.endPick(order.tabId, true);
      this.driven.add(order.tabId);
    }
    return driver.perform(order);
  }

  /** The driver of a page that agents have already used. */
  private opened(tabId: string): Driver | undefined {
    const page = this.pages.opened(tabId);
    return page && this.drivers.get(page);
  }

  private driver(tabId: string): Driver {
    const page = this.pages.page(tabId);
    let driver = this.drivers.get(page);
    if (!driver) {
      driver = new Driver(page, () => ({ driven: this.driven.has(tabId), shown: this.pages.isShown(tabId) }));
      this.drivers.set(page, driver);
    }
    return driver;
  }

  private settle(tabId: string): void {
    // The driver would take the protocol away from the choice; it settles the page after that.
    if (this.picks.has(tabId)) return;
    this.leaveBehind(this.opened(tabId)?.settle());
  }

  /** Nobody waits for this work, and it fails only with a page that is gone. */
  private leaveBehind(work: Promise<void> | undefined): void {
    work?.catch((error: Error) => console.error(`A page of the browser: ${error.message}`));
  }

  private state(tabId: string): BrowserState | null {
    const page = this.pages.opened(tabId);
    return page ? { ...page.state(), tabId } : null;
  }

  private changed(tabId: string): void {
    // A closed tab says a few last words.
    const state = this.pages.tab(tabId) ? this.state(tabId) : null;
    if (!state) return;
    const { url, title } = state;
    if (url && url !== "about:blank") this.events.at(tabId, url, title || new URL(url).host);
    this.events.state(state);
  }
}
