import { createHash } from "node:crypto";
import { isWeb, siteOf } from "@shared/sites";

/** What Electron tells about a frame, also about the page itself. */
export interface Shown {
  url: string;
  /** `null` as a text for a document that is sealed off from every site. */
  origin: string;
  frameTreeNodeId: number;
  parent: Shown | null;
  isDestroyed(): boolean;
}

/** Documents a page makes itself. Their address does not say whose they are. */
const MADE = /^(blob|data):/i;
const LIMIT = 10_000;

/** Such an address may hold the whole document. The part after `#` is only a place in it. */
function nameOf(url: string): string {
  const hash = createHash("sha256").update(url.split("#")[0]);
  return `${new URL(url).protocol}${hash.digest("hex").slice(0, 16)}`;
}

/** A frame can go away at any moment, and then it tells nothing any more. */
function originOf(frame: Shown): string {
  try {
    return frame.origin;
  } catch {
    return "null";
  }
}

/**
 * Knows whose content a page and its frames show, see `siteOf`. The address tells it for pages of the web, and the origin
 * for most of what they make themselves. A sealed document has neither, so its maker is kept from the moment it was opened:
 * when it comes back from the history, nothing else tells.
 */
export class Owners {
  /** Whose content each frame has shown last: what it opens next belongs to that one as well. */
  private readonly led = new Map<number, string>();
  /** The makers of sealed documents. */
  private readonly makers = new Map<string, string | null>();
  /** The same for the page itself. */
  private last: string | null = null;

  /** The page has gone to another address. */
  opened(page: Shown, url: string): void {
    const hadOthers = this.led.size > 0;
    this.led.clear();
    if (this.isSealed(page, url)) {
      // A frame may lead the whole page away, and nothing tells whether it was one.
      if (!this.makers.has(nameOf(url)) && (this.last !== null || !hadOthers)) this.keep(url, this.last);
      this.last = this.makerOf(url);
    } else this.last = this.webSite(page, url);
  }

  /** A frame of the page has gone to another address. */
  went(frame: Shown, url: string): void {
    const { frameTreeNodeId: id } = frame;
    let site: string | null;
    if (this.isSealed(frame, url)) {
      const maker = this.led.get(id) ?? this.of(frame.parent);
      // The user's own page may show the same document as another site; then it still belongs to that one.
      if (maker !== undefined && (maker !== null || !this.makers.has(nameOf(url)))) this.keep(url, maker);
      site = this.makerOf(url);
    } else site = this.webSite(frame, url);
    if (site === null) this.led.delete(id);
    else this.led.set(id, site);
  }

  /** `undefined`: the frame is gone, so nobody can tell. */
  of(frame: Shown | null | undefined): string | null | undefined {
    try {
      return frame ? this.find(frame) : undefined;
    } catch {
      // It went away just now.
      return undefined;
    }
  }

  private find(frame: Shown): string | null | undefined {
    if (frame.isDestroyed()) return undefined;
    const web = [frame.url, frame.origin].find(isWeb);
    if (web) return siteOf(web);
    if (MADE.test(frame.url)) return this.makerOf(frame.url);
    // `about:srcdoc` and an empty frame have their content from the frame around.
    return frame.parent ? (this.led.get(frame.frameTreeNodeId) ?? this.of(frame.parent)) : siteOf(frame.url);
  }

  private isSealed(frame: Shown, url: string): boolean {
    return MADE.test(url) && !isWeb(originOf(frame));
  }

  /** `null` also for an empty page and for `about:srcdoc`: nothing in them leads anywhere without the frame around. */
  private webSite(frame: Shown, url: string): string | null {
    const web = [url, originOf(frame)].find(isWeb);
    return web ? siteOf(web) : null;
  }

  /** Without a maker a sealed document is a site of its own that nobody has allowed. */
  private makerOf(url: string): string | null {
    const name = nameOf(url);
    const maker = this.makers.get(name);
    return maker === undefined ? name : maker;
  }

  private keep(url: string, maker: string | null): void {
    if (this.makers.size < LIMIT) this.makers.set(nameOf(url), maker);
  }
}
