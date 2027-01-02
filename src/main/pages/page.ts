import type { BrowserState } from "@shared/api";
import { isSettingsKey, nextZoom, zoomDirection } from "@shared/keys";
import { isLocal, isWeb, pageUrl, siteOf } from "@shared/sites";
import { t } from "@shared/texts";
import type { ChatImage } from "@shared/types";
import { type Input, type Session, type WebContents, WebContentsView, type WebFrameMain, webFrameMain } from "electron";
import type { Size } from "../browser/orders";
import type { Strange } from "./frames";
import { Leaving } from "./leaving";
import { Owners } from "./owners";

export interface PageEvents {
  changed(): void;
  /** The page wants to open another one. */
  opens(url: string): void;
  /** The user has pressed the key of the app that opens its settings. */
  settings(): void;
  /** The answer to a message box; `undefined` shows it to the user. */
  answer(box: MessageBox): boolean | undefined;
  /** Whether the page may be left although it has unsaved input. */
  leaves(): boolean;
}

export interface MessageBox {
  type: "alert" | "confirm" | "prompt";
  text: string;
  /** Of the page or the frame that shows it; `undefined` if that is gone. */
  site: string | null | undefined;
}

/** How Electron itself tells about a message box and takes the answer. */
type BoxListener = (
  box: { frame: WebFrameMain | null; dialogType: MessageBox["type"]; messageText: string },
  answer: (accepted: boolean, text: string) => void,
) => void;

/** A line of the console or a request, together with the site it belongs to. */
interface Entry {
  site: string | null;
  text: string;
}

/** Whether an agent may know about a site. */
type May = (site: string | null) => boolean;

export interface Requested {
  url: string;
  resourceType: string;
  /** Who has sent it; nobody if that is gone already. */
  frame?: WebFrameMain | null;
}

/** The longer side of a picture for a chat: models make larger ones smaller themselves. */
const SHOT_SIDE = 2000;
const LOG_LIMIT = 200;
const ENTRY_LIMIT = 2000;
/** How long after a click or a key a page may open another one, as in other browsers. */
const OPEN_MS = 5000;
const INPUT = new Set(["mouseDown", "mouseUp", "keyDown", "rawKeyDown", "gestureTap", "touchStart"]);
/** An address that led to a download or to another address is no failure. */
export const ABORTED = -3;
/** For a server that is just being started, one in WSL, and a page that got lost: see `Page.failed`. */
const TRIES = 4;
const TRY_AGAIN_MS = 700;
/** Nothing listens at the address; the second one is what is known of it if the page comes through a server. */
const REFUSED = "ERR_CONNECTION_REFUSED";
const REFUSED_THERE = "ERR_SOCKS_CONNECTION_FAILED";
/** Electron may tell what a server has answered only after it has told that the loading has stopped. */
const TOLD_LATE_MS = 300;
const ELSEWHERE_MS = 100;

/** One try to open an address. */
interface Try {
  /** The page before is being left. Until then it may still ask the user to stay. */
  begun: boolean;
  /** What the server has sent: a page, or an answer without one, such as an empty one. */
  answer: "page" | "none" | undefined;
  /** That page was shown, or there is a reason why it was not. */
  arrived: boolean;
  /** This try has ended without a page, and nothing is decided or loaded yet. */
  waits: boolean;
  /** Meanwhile the page before goes to another address: what is told now belongs to that. */
  elsewhere: boolean;
}
const NEW: Try = { begun: false, answer: undefined, arrived: false, waits: false, elsewhere: false };

/** An address that is being opened. */
interface Opening extends Try {
  readonly url: string;
  /** How often it may still be asked for, with this time. */
  tries: number;
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** One page of the built-in browser: what the user sees and what an agent works with. */
export class Page {
  readonly view: WebContentsView;
  /** Kept here, because a view without its page has none. */
  readonly contents: WebContents;
  /** Size the page is told to have instead of the real one. */
  emulated: Size | null = null;
  private error: string | undefined;
  /** Why the process of the page has ended, until another page stands in its place. */
  private ended: string | undefined;
  /** A process of the tab has crashed, and since then only empty pages have stood there. Good for one more try. */
  private crashed = false;
  /** The last click or key that has not opened a page yet. */
  private lastInput = 0;
  /** Address that is tried again if need be; anything else the page does ends that. */
  private trying: Opening | undefined;
  private readonly owners = new Owners();
  private readonly leaving: Leaving;
  private readonly logs = { console: [] as Entry[], requests: [] as Entry[] };

  constructor(
    session: Session,
    private readonly events: PageEvents,
    /** For pages that come through a server: when the way there is set. */
    private readonly way: () => Promise<void> | undefined = () => undefined,
  ) {
    this.view = new WebContentsView({ webPreferences: { session, sandbox: true, contextIsolation: true } });
    this.contents = this.view.webContents;
    this.leaving = new Leaving(this.contents);
    this.view.setBackgroundColor("#ffffff");
    // A call with sound and picture would otherwise go past the server.
    if (way()) this.contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
    this.follow();
    this.guard();
    this.watchBoxes();
  }

  get loading(): boolean {
    return this.trying !== undefined || this.contents.isLoadingMainFrame();
  }

  get site(): string | null {
    const { contents } = this;
    const own = contents.isCrashed() ? undefined : this.owners.of(contents.mainFrame);
    // Instead of a page that could not be loaded there is one of Chromium.
    return own === undefined || own === "chrome-error:" ? siteOf(contents.getURL()) : own;
  }

  /** Frames of sites the agent may not work with. What stands inside of such a frame is drawn within it. */
  strangeFrames(may: May): Strange[] {
    const strange = this.frames().flatMap((frame) => {
      const site = this.owners.of(frame);
      return site === undefined || site === null || may(site) ? [] : [{ frame, site }];
    });
    const isInside = ({ parent }: WebFrameMain): boolean =>
      parent !== null && (strange.some(({ frame }) => frame === parent) || isInside(parent));
    return strange.filter(({ frame }) => !isInside(frame)).map(({ frame: { url }, site }) => ({ url, site }));
  }

  /** Where the frames are. Of a site the agent may not know about only its name: the rest may be private. */
  frameUrls(may: May): string[] {
    const urls = this.frames().flatMap((frame) => {
      const { url, origin } = frame;
      const site = this.owners.of(frame);
      if (isWeb(url)) return may(siteOf(url)) ? [url] : [new URL(url).origin];
      // Nobody can open such an address, but the agent should know that there is something.
      return site ? [isWeb(origin) ? origin : site] : [];
    });
    return [...new Set(urls)].slice(0, 10);
  }

  /** The site that gets the keys. */
  get focusedSite(): string | null {
    return this.owners.of(this.contents.focusedFrame) ?? this.site;
  }

  /** An agent has done something that counts as a click. */
  touched(): void {
    this.lastInput = Date.now();
  }

  state(): Omit<BrowserState, "tabId"> {
    const { contents } = this;
    const { navigationHistory: history } = contents;
    return {
      ...{ url: contents.getURL(), title: contents.getTitle(), loading: this.loading },
      ...{ canGoBack: history.canGoBack(), canGoForward: history.canGoForward() },
      ...{ error: this.trying === undefined ? this.error : undefined, size: this.emulated },
    };
  }

  /** The user wants to see something else, also when the page hangs. */
  leave(to: { address: string } | "back" | "forward" | "reload"): void {
    if (typeof to === "string") this.leaving.to(() => this.go(to));
    else {
      // What is no address has to be refused at once.
      const url = pageUrl(to.address);
      this.leaving.to(() => this.navigate(url));
    }
  }

  /** A server has answered to the address that is being opened. */
  answered(answer: "page" | "none"): void {
    if (this.trying && !this.trying.elsewhere) this.trying.answer = answer;
  }

  /** An address has led to a file and not to a page. `urls`: where it was asked for, and where that has led. */
  downloads(urls: string[]): void {
    this.leaving.arrived();
    if (!this.trying) return;
    // The user may have written it in another way than the download says it.
    const [wanted] = new URL(this.trying.url).href.split("#");
    if (urls.some((url) => url.split("#")[0] === wanted)) this.settled();
  }

  /**
   * Failures are a part of the state, so nothing has to wait for the page. Returns whether this very address may still
   * give one: it has not yet, and nothing else has been opened instead.
   */
  navigate(address: string): () => boolean {
    const own: Opening = { url: pageUrl(address), tries: TRIES, ...NEW };
    this.trying = own;
    this.load(own);
    return () => this.trying === own && (!own.arrived || own.waits);
  }

  private load(own: Opening): void {
    const { tries } = own;
    // The end of an earlier try may be told late, or never.
    const isThis = () => this.trying === own && own.tries === tries;
    const way = this.way();
    const loaded = way
      ? way.then(() => (this.isStill(own) ? this.contents.loadURL(own.url) : undefined))
      : this.contents.loadURL(own.url);
    loaded.then(
      () => {
        if (isThis()) this.settled();
      },
      ({ code }: { code?: string }) => (isThis() ? this.failed(own, code) : undefined),
    );
  }

  /** No program listens at an address of the computer the page comes from. */
  private isRefused(url: string, code: string | undefined): boolean {
    return isLocal(url) && code === (this.way() ? REFUSED_THERE : REFUSED);
  }

  /** The tab may be closed before the way to the server is set. */
  private isStill(own: Opening): boolean {
    return this.trying === own && !this.contents.isDestroyed();
  }

  /** The way to the server is there again. */
  tryAgain(): void {
    if (this.error === undefined || this.trying || this.ended !== undefined) return;
    const url = this.contents.getURL();
    if (isWeb(url)) this.navigate(url);
  }

  /**
   * Whether another try makes sense. Around a crash Chromium may lose the next page, before or after the server has sent
   * it: the loading stops, nothing is shown and nothing is told, which Electron calls `ERR_FAILED`. It also calls so what
   * is no loss: an empty answer, an address of another program, or a user who stays because of unsaved input. Not every
   * answer is told, for example not that of a worker of the site, so without one only a crash speaks for a loss.
   */
  private async failed(own: Opening, code: string | undefined): Promise<void> {
    if (own.waits) return;
    own.waits = true;
    const refused = this.isRefused(own.url, code);
    if (code === "ERR_FAILED" && !own.arrived) await pause(TOLD_LATE_MS);
    if (this.trying !== own) return;
    const crashed = own.answer === undefined && this.crashed;
    const lost = code === "ERR_FAILED" && !own.arrived && (crashed || own.answer === "page");
    if (own.tries <= 1 || !(refused || lost)) {
      this.settled();
      return;
    }
    if (crashed) this.crashed = false;
    await pause(TRY_AGAIN_MS);
    // The user or the page before may go elsewhere meanwhile. That ends this one, unless it leads to a file.
    while (this.trying === own && own.elsewhere && this.contents.isLoadingMainFrame()) await pause(ELSEWHERE_MS);
    if (this.trying !== own) return;
    Object.assign(own, NEW, { tries: own.tries - 1 });
    this.load(own);
  }

  /** There is a page now, or a reason why there is none. What happens to it later is no matter of the address. */
  private arrived(): void {
    this.leaving.arrived();
    if (this.trying?.waits) this.trying = undefined;
    else if (this.trying) this.trying.arrived = true;
  }

  private settled(): void {
    this.trying = undefined;
    if (!this.contents.isDestroyed()) this.events.changed();
  }

  /** Without other tries: the page may be the answer to a form, which must not be sent again unasked. */
  go(action: "back" | "forward" | "reload"): void {
    this.trying = undefined;
    const { navigationHistory: history } = this.contents;
    if (action === "back") history.goBack();
    else if (action === "forward") history.goForward();
    else this.contents.reload();
  }

  /** The page as the user sees it; nothing if it is not drawn just now. */
  async shot(): Promise<ChatImage | undefined> {
    const picture = await this.contents.capturePage().catch(() => undefined);
    if (!picture || picture.isEmpty()) return undefined;
    const { width, height } = picture.getSize();
    const share = Math.min(1, SHOT_SIDE / Math.max(width, height));
    const fitting = share < 1 ? picture.resize({ width: Math.round(width * share), quality: "best" }) : picture;
    return { mediaType: "image/png", base64: fitting.toPNG().toString("base64") };
  }

  toggleDevTools(): void {
    if (this.contents.isDevToolsOpened()) this.contents.closeDevTools();
    else this.contents.openDevTools({ mode: "detach" });
  }

  /** Entries of the page and its frames, but only of sites the agent may know about. */
  log(kind: "console" | "requests", may: May): string[] {
    return this.logs[kind].filter(({ site }) => may(site)).map(({ text }) => text);
  }

  /** A page and a frame belong to where they lead, everything else to the frame that has asked for it. */
  addRequest(text: string, { url, resourceType, frame }: Requested): void {
    const leads = resourceType === "mainFrame" || resourceType === "subFrame";
    const site = leads ? undefined : this.owners.of(frame);
    this.add("requests", text, site === undefined ? siteOf(url) : site);
  }

  close(): void {
    // The next try would meet a page that is gone.
    this.trying = undefined;
    if (!this.contents.isDestroyed()) this.contents.close();
  }

  private frames(): WebFrameMain[] {
    const { mainFrame } = this.contents;
    return mainFrame.framesInSubtree.filter((frame) => frame !== mainFrame && !frame.isDestroyed());
  }

  private add(kind: "console" | "requests", text: string, site: string | null): void {
    const log = this.logs[kind];
    log.push({ site, text: text.slice(0, ENTRY_LIMIT) });
    if (log.length > LOG_LIMIT) log.shift();
  }

  private follow(): void {
    const { contents, events } = this;
    const changed = () => {
      if (!contents.isDestroyed()) events.changed();
    };
    contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument) return;
      if (this.trying) this.trying[this.trying.waits ? "elsewhere" : "begun"] = true;
      this.error = undefined;
      this.logs.console = [];
      this.logs.requests = [];
      changed();
    });
    contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === ABORTED) return;
      this.arrived();
      this.ended = undefined;
      this.crashed = false;
      this.error = this.isRefused(url, description) ? REFUSED : description || String(code);
      changed();
    });
    contents.on("render-process-gone", (_event, { reason }) => {
      this.crashed = true;
      const { trying } = this;
      if (trying && !trying.begun && !trying.arrived && !trying.waits) {
        // The page before was still being asked whether it may be left. Chromium may wait for its answer for ever, and
        // would not even take the next try.
        this.failed(trying, "ERR_FAILED");
        contents.stop();
      }
      this.ended = t().browser.crashed(reason);
      this.error = this.ended;
      changed();
    });
    contents.on("did-start-loading", changed);
    contents.on("did-stop-loading", () => {
      // Also an address that gives no page has given its answer, but then nothing stands in the place of the last one.
      this.leaving.arrived();
      this.error ??= this.ended;
      changed();
    });
    contents.on("did-navigate", (_event, url) => {
      this.arrived();
      // The crash of the page before may have been told while this one was on its way.
      if (this.error === this.ended) this.error = undefined;
      this.ended = undefined;
      // After a crash the driver puts an empty page there before it opens the next one.
      if (url !== "about:blank") this.crashed = false;
      // The click belonged to the page before.
      this.lastInput = 0;
      this.owners.opened(contents.mainFrame, url);
      const { navigationHistory: history } = contents;
      // The empty page of a new tab is no place to go back to.
      if (history.getActiveIndex() === 1 && history.getEntryAtIndex(0)?.url === "about:blank") {
        history.removeEntryAtIndex(0);
      }
      changed();
    });
    contents.on("did-frame-navigate", (_event, url, _code, _status, isMainFrame, processId, routingId) => {
      const frame = isMainFrame ? undefined : webFrameMain.fromId(processId, routingId);
      if (frame) this.owners.went(frame, url);
    });
    contents.on("did-navigate-in-page", changed);
    contents.on("page-title-updated", changed);
    contents.on("console-message", ({ level, message, lineNumber, sourceId, frame }) => {
      const site = this.owners.of(frame);
      if (site === undefined) return;
      this.add("console", `[${level}] ${message}${sourceId ? ` (${sourceId}:${lineNumber})` : ""}`, site);
    });
  }

  private guard(): void {
    const { contents, events } = this;
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url) && Date.now() - this.lastInput < OPEN_MS) {
        this.lastInput = 0;
        events.opens(url);
      }
      return { action: "deny" };
    });
    contents.on("input-event", (_event, { type }) => {
      if (INPUT.has(type)) this.touched();
    });
    // Without an answer such a page could never be left, and nothing would say why.
    contents.on("will-prevent-unload", (event) => {
      if (events.leaves()) event.preventDefault();
    });
    // Developers sign the certificates of their own servers themselves.
    contents.on("certificate-error", (event, url, _error, _certificate, answer) => {
      if (!isLocal(url)) return;
      event.preventDefault();
      answer(true);
    });
    contents.on("before-input-event", (event, input) => {
      if (this.onKey(input)) event.preventDefault();
    });
    contents.on("zoom-changed", (_event, direction) => this.zoom(direction === "in" ? 1 : -1));
  }

  /**
   * Electron shows the message boxes of a page by itself and has no public way to answer them before that, see ADR-0004.
   * Without its listener they are refused, so that no page stops for ever.
   */
  private watchBoxes(): void {
    const name = "-run-dialog";
    const boxes = this.contents as unknown as NodeJS.EventEmitter;
    const [show] = boxes.listeners(name) as BoxListener[];
    boxes.removeAllListeners(name);
    const listener: BoxListener = (box, answer) => {
      const { dialogType: type, messageText: text, frame } = box;
      const own = this.events.answer({ type, text, site: frame ? this.owners.of(frame) : this.site });
      if (own === undefined && show) show(box, answer);
      else answer(own ?? false, "");
    };
    boxes.on(name, listener);
  }

  /** Like any other browser: the size belongs to the site. A page of another size is measured in exact dots. */
  private zoom(direction: 1 | -1 | 0): void {
    if (!this.emulated) this.contents.setZoomFactor(nextZoom(this.contents.getZoomFactor(), direction));
  }

  /** The page has the focus, so keys of the app have to be taken here. */
  private onKey({ type, code, control, shift, alt, meta }: Input): boolean {
    if (type !== "keyDown" || alt || meta) return false;
    const key = { code, ctrlKey: control, shiftKey: shift, altKey: alt, metaKey: meta };
    const direction = zoomDirection(key);
    if (code === "F12") this.toggleDevTools();
    else if (code === "F5" || (control && code === "KeyR")) this.leave("reload");
    else if (isSettingsKey(key)) this.events.settings();
    else if (direction !== null) this.zoom(direction);
    else return false;
    return true;
  }
}
