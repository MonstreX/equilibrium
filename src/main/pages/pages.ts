import type { Rect } from "@shared/api";
import { restingTabs } from "@shared/inactive";
import { isWeb } from "@shared/sites";
import type { AppState, BrowserTab } from "@shared/types";
import { BrowserWindow, type Session, session } from "electron";
import type { Size } from "../browser/orders";
import { Page, type PageEvents, type Requested } from "./page";

/** Size of a page nobody has looked at yet. */
const DEFAULT_SIZE: Size = { width: 1280, height: 800 };
/** What a page may do without asking; the rest, such as the camera or programs of the computer, is refused. */
const ALLOWED = new Set(["clipboard-sanitized-write", "fullscreen", "pointerLock"]);
/** With these answers of a server the page before stays. */
const NO_PAGE = new Set([204, 205]);

/** How the pages of a project get to their sites: `null` from this computer, otherwise through a server, or not at all. */
export type Through = { port?: number } | null;
/** Nothing listens there, so without a connection a page fails. Directly it would show another `localhost`. */
const NOWHERE = 1;

/** The way of a project whose pages come through a server. */
interface Route {
  port: number;
  /** Nothing may be loaded before. */
  ready: Promise<void>;
}

const partition = (projectId: string) => `persist:project-${projectId}`;

/** Pages of the browser tabs. A page is loaded when its tab is shown or an agent needs it. */
export class Pages {
  private readonly pages = new Map<string, Page>();
  private readonly sessions = new Map<string, Session>();
  private readonly routes = new Map<string, Route>();
  private state: Pick<AppState, "tabs" | "projects"> = { tabs: [], projects: [] };
  private shown: { tabId: string; rect: Rect } | undefined;
  /** A window nobody sees: only a page inside of a window is drawn, and an agent takes pictures of hidden ones. */
  private backstage: BrowserWindow | undefined;

  constructor(
    private readonly window: () => BrowserWindow | undefined,
    private readonly events: (tabId: string) => PageEvents,
    private readonly through: (projectId: string) => Through = () => null,
  ) {}

  /** Follows the state of the core: pages end with their tabs, and the data of a project with the project. */
  follow(state: AppState): void {
    const { projects } = this.state;
    this.state = state;
    for (const tabId of [...this.pages.keys()]) if (!this.tab(tabId)) this.close(tabId);
    for (const { id } of projects) {
      if (state.projects.some((project) => project.id === id)) continue;
      this.forget(id).catch((error: Error) => console.error(`Data of a removed project: ${error.message}`));
    }
    for (const [projectId, own] of this.sessions) this.route(projectId, own);
  }

  /** The browser tab with this number, if there is one that may have a page: its project is not put aside. */
  tab(tabId: string): BrowserTab | undefined {
    if (restingTabs(this.state).has(tabId)) return undefined;
    const tab = this.state.tabs.find(({ id }) => id === tabId);
    return tab?.kind === "browser" ? tab : undefined;
  }

  /** The page if it has already been loaded. */
  opened(tabId: string): Page | undefined {
    return this.pages.get(tabId);
  }

  /** The page of the tab. One that is not opened yet begins with `first` instead of the last address of the tab. */
  page(tabId: string, first?: string): Page {
    const opened = this.pages.get(tabId);
    if (opened) return opened;
    const tab = this.tab(tabId);
    if (!tab) throw new Error("This browser tab is closed.");
    const { projectId } = tab;
    const own = this.session(projectId);
    const page = new Page(own, this.events(tabId), () => this.routes.get(projectId)?.ready);
    this.pages.set(tabId, page);
    this.place(tabId, page);
    const address = first || tab.url;
    if (address) page.navigate(address);
    return page;
  }

  /** Whether the user sees the page. */
  isShown(tabId: string): boolean {
    return this.shown?.tabId === tabId && this.window()?.isMinimized() === false;
  }

  /** Puts the page into its place in the window or takes it away. */
  layout(tabId: string, rect: Rect | null): void {
    if (rect) this.shown = { tabId, rect };
    else if (this.shown?.tabId === tabId) this.shown = undefined;
    else return;
    if (rect) this.page(tabId);
    this.placeAll();
  }

  /** The interface is loaded anew and will tell the place again. */
  hide(): void {
    this.shown = undefined;
    this.placeAll();
  }

  /** The window was minimized or came back. */
  placeAll(): void {
    for (const [tabId, page] of this.pages) this.place(tabId, page);
  }

  dispose(): void {
    for (const tabId of [...this.pages.keys()]) this.close(tabId);
    this.backstage?.destroy();
    this.backstage = undefined;
  }

  private close(tabId: string): void {
    this.pages.get(tabId)?.close();
    this.pages.delete(tabId);
    if (this.shown?.tabId === tabId) this.shown = undefined;
  }

  /** Nobody can reach the data of a removed project any more. */
  private async forget(projectId: string): Promise<void> {
    this.sessions.delete(projectId);
    this.routes.delete(projectId);
    await session.fromPartition(partition(projectId)).clearData();
  }

  private place(tabId: string, page: Page): void {
    const { view } = page;
    if (page.contents.isDestroyed()) return;
    const window = this.window();
    if (window && !window.isMinimized() && this.shown?.tabId === tabId) {
      window.contentView.addChildView(view);
      view.setBounds(this.shown.rect);
      return;
    }
    // Otherwise nothing in the window would have the focus, and the page of the app would think that nobody is there.
    if (page.contents.isFocused()) window?.webContents.focus();
    this.backstage ??= new BrowserWindow({ show: false, focusable: false, skipTaskbar: true });
    this.backstage.contentView.addChildView(view);
    const { width, height } = view.getBounds();
    if (width === 0 || height === 0) view.setBounds({ x: 0, y: 0, ...DEFAULT_SIZE });
  }

  /** The port is another one with every connection. */
  private route(projectId: string, own: Session): void {
    const through = this.through(projectId);
    if (!through) return;
    const { port = NOWHERE } = through;
    const before = this.routes.get(projectId);
    if (before?.port === port) return;
    const turn = async () => {
      await before?.ready;
      // Also `localhost`, which otherwise never goes through a proxy.
      await own.setProxy({ proxyRules: `socks5://127.0.0.1:${port}`, proxyBypassRules: "<-loopback>" });
      if (before) await own.closeAllConnections();
    };
    this.routes.set(projectId, { port, ready: turn() });
    if (!before || port === NOWHERE) return;
    // The connection is back, and with it what could not be loaded meanwhile.
    for (const [tabId, page] of this.pages) if (this.tab(tabId)?.projectId === projectId) page.tryAgain();
  }

  /** Each project has cookies and storage of its own. */
  private session(projectId: string): Session {
    const known = this.sessions.get(projectId);
    if (known) return known;
    const own = session.fromPartition(partition(projectId));
    // Some sites turn away a browser with a name they do not know.
    own.setUserAgent(own.getUserAgent().replace(/ (?:equilibrium|electron)\/\S+/gi, ""));
    own.setPermissionRequestHandler((_contents, permission, answer) => answer(ALLOWED.has(permission)));
    own.setPermissionCheckHandler((_contents, permission) => ALLOWED.has(permission));
    const log = (contentsId: number | undefined, result: string, request: Requested & { method: string }) => {
      const { method, url, resourceType } = request;
      this.find(contentsId)?.addRequest(`${result} ${method} ${url} (${resourceType})`, request);
    };
    // Not told of a redirect, only of what stands at its end. With another program that is the redirect itself.
    own.webRequest.onResponseStarted(({ webContentsId, statusCode, resourceType }) => {
      if (resourceType === "mainFrame") this.find(webContentsId)?.answered(NO_PAGE.has(statusCode) ? "none" : "page");
    });
    own.webRequest.onBeforeRedirect(({ webContentsId, redirectURL, resourceType }) => {
      if (resourceType === "mainFrame" && !isWeb(redirectURL)) this.find(webContentsId)?.answered("none");
    });
    own.webRequest.onCompleted((request) => log(request.webContentsId, String(request.statusCode), request));
    own.webRequest.onErrorOccurred((request) => log(request.webContentsId, request.error, request));
    own.on("will-download", (_event, item, contents) => this.find(contents?.id)?.downloads(item.getURLChain()));
    this.sessions.set(projectId, own);
    this.route(projectId, own);
    return own;
  }

  /** Requests of the developer tools have no page here. */
  private find(contentsId: number | undefined): Page | undefined {
    return [...this.pages.values()].find(({ contents }) => !contents.isDestroyed() && contents.id === contentsId);
  }
}
