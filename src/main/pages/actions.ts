import { within } from "@shared/waits";
import { nativeImage } from "electron";
import { type Answer, type Command, isHistory, type Size, type Target } from "../browser/orders";
import { covers, isSeen } from "./frames";
import { keyEvents } from "./keys";
import { type AxNode, outline } from "./outline";
import { ABORTED, type Page } from "./page";
import { type Steps, StrangeSite, sleep } from "./steps";

/** Longer sides are made smaller by the model itself, and then its coordinates would not fit. */
const MAX_SIDE = 1500;
const TEXT_LIMIT = 20_000;
const LOAD_MS = 20_000;
const CODE_MS = 15_000;
const FIT_MS = 2000;
/** The first picture of a hidden page may never come, for example if it has a frame; the next one does. */
const PICTURE_MS = [1500, 3000, 6000];

const EMPTY = { console: "The console is empty.", requests: "There were no requests." };

interface Point {
  x: number;
  y: number;
}

interface Evaluated {
  result: { value?: unknown; description?: string; type: string };
  exceptionDetails?: { text: string; exception?: { description?: string; value?: unknown } };
}

/** The browser still shows the page before, which has nothing to do with the order. */
export class NoAnswer extends Error {}

function cut(text: string): string {
  return text.length > TEXT_LIMIT
    ? `${text.slice(0, TEXT_LIMIT)}\n… ${text.length - TEXT_LIMIT} characters more`
    : text;
}

/** What an agent can do with a page, through the DevTools protocol. The words are for the agent, so they are English. */
export class Actions {
  /** Elements of the last reading. Their numbers mean nothing on another page. */
  private refs = new Set<number>();
  /** The address that was opened last has given a page or a failure. */
  private arrived = true;
  private readonly page: Page;

  constructor(private readonly steps: Steps) {
    this.page = steps.page;
    const { contents } = this.page;
    contents.on("did-navigate", () => {
      this.refs.clear();
      this.arrived = true;
    });
    contents.on("did-fail-load", (_event, code, _text, _url, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) this.arrived = true;
    });
  }

  /** `opened` hears of an address and how to learn whether it may still give a page, see `Page.navigate`. */
  async act(command: Command, opened: (mayCome: () => boolean) => void): Promise<Answer> {
    switch (command.do) {
      case "look":
        return "";
      case "open":
        await this.open(command.url, opened);
        return "";
      case "read":
        return this.read();
      case "screenshot":
        return this.screenshot();
      case "click":
        await this.click(command.target, command.times, command.button);
        return "Clicked.";
      case "type":
        await this.type(command.text, command);
        return "Typed.";
      case "press":
        await this.press(command.key);
        return "Pressed.";
      case "scroll":
        return this.scroll(command.target, { x: command.right, y: command.down });
      case "evaluate":
        this.page.touched();
        return this.evaluate(command.code);
      case "log":
        return cut(this.page.log(command.kind, this.steps.may).join("\n")) || EMPTY[command.kind];
      case "resize":
        await this.resize(command.size);
        return command.size
          ? `The page is now ${command.size.width}×${command.size.height}.`
          : "The page has its real size.";
    }
  }

  private async open(address: string, opened: (mayCome: () => boolean) => void): Promise<void> {
    this.arrived = false;
    if (isHistory(address)) this.page.go(address);
    else opened(this.page.navigate(address));
    await this.steps.settled(LOAD_MS);
    if (this.page.loading && !this.arrived) {
      throw new NoAnswer(
        `${address} has not answered in ${LOAD_MS / 1000} seconds. The browser is still waiting for it.`,
      );
    }
    await this.steps.wake();
  }

  private async read(): Promise<string> {
    const { nodes } = await this.steps.send<{ nodes: AxNode[] }>("Accessibility.getFullAXTree");
    const { text, refs } = outline(nodes);
    this.refs = refs;
    const frames = this.page.frameUrls(this.steps.may).join(" ");
    const rest = frames && `\nWhat is inside of frames is not shown here. Open their addresses to read it: ${frames}`;
    return (text || "The page is empty.") + rest;
  }

  private async screenshot(): Promise<{ data: string; note?: string }> {
    const { width, height } = await this.size();
    await this.steps.admitFrames((box) => isSeen(box, { width, height }));
    const data = await this.picture();
    const share = Math.min(1, MAX_SIDE / Math.max(width, height));
    // Screens with larger dots give larger pictures; here one dot is one unit of the page.
    const picture = nativeImage
      .createFromBuffer(Buffer.from(data, "base64"))
      .resize({ width: Math.round(width * share), quality: "best" });
    return {
      data: picture.toPNG().toString("base64"),
      note: share < 1 ? `Divide coordinates in this picture by ${share.toFixed(3)} before you use them.` : undefined,
    };
  }

  private async picture(): Promise<string> {
    for (const limit of PICTURE_MS) {
      const shot = this.steps.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      const done = await within(limit, shot).catch(() => undefined);
      this.steps.queue.check();
      if (done) return done.data;
    }
    throw new Error("The page did not give a picture in time.");
  }

  private async click(target: Target, times: number, button: "left" | "right"): Promise<void> {
    const point = await this.point(target);
    await this.steps.admitFrames((box) => covers(box, point));
    const events = [this.mouse("mouseMoved", point)];
    for (let clickCount = 1; clickCount <= times; clickCount++) {
      events.push(this.mouse("mousePressed", point, { button, clickCount }));
      events.push(this.mouse("mouseReleased", point, { button, clickCount }));
    }
    await this.steps.input("Input.dispatchMouseEvent", events);
    await this.steps.settled();
  }

  private async type(text: string, { ref, replace, submit }: { ref?: number; replace?: boolean; submit?: boolean }) {
    if (ref !== undefined) {
      this.known(ref);
      await this.steps.send("DOM.focus", { backendNodeId: ref });
    }
    if (replace) {
      await this.keys([{ type: "rawKeyDown", key: "a", commands: ["selectAll"] }]);
      if (!text) await this.press("Backspace");
    }
    if (text) {
      this.steps.admit(this.page.focusedSite);
      await this.steps.send("Input.insertText", { text });
    }
    if (submit) await this.submit();
  }

  /** The text is in the field already, so asking for a permission and doing everything again would put it there twice. */
  private async submit(): Promise<void> {
    // The page may move the focus because of the text, and the browser hears about that a moment later.
    await this.steps.settled();
    try {
      await this.press("Enter");
    } catch (error) {
      if (!(error instanceof StrangeSite)) throw error;
      throw new Error(
        `The text is typed, but Enter is not pressed: the focus has gone to ${error.site}, which needs a permission of ` +
          "the user. Use `press` if Enter belongs there.",
      );
    }
  }

  private async press(combination: string): Promise<void> {
    await this.keys(keyEvents(combination));
    await this.steps.settled();
  }

  /** Keys go where the focus is, and that may be a frame of another site. */
  private async keys(events: Record<string, unknown>[]): Promise<void> {
    this.steps.admit(this.page.focusedSite);
    this.page.touched();
    await this.steps.input("Input.dispatchKeyEvent", events);
  }

  private async scroll(target: Target, by: Point): Promise<string> {
    const aimed = target.ref !== undefined || target.x !== undefined;
    const { width, height } = await this.size();
    const point = aimed ? await this.point(target) : { x: width / 2, y: height / 2 };
    const place = "[scrollY, document.documentElement.scrollHeight - innerHeight].map(Math.round).join(' of ')";
    const start = await this.evaluate(place);
    if (by.x || by.y) {
      await this.steps.admitFrames((box) => covers(box, point));
      const wheel = this.mouse("mouseWheel", point, { deltaX: by.x, deltaY: by.y });
      await this.steps.input("Input.dispatchMouseEvent", [wheel]);
    }
    // The page moves smoothly; it has arrived when it stays where it is. A busy one begins later.
    let before = start;
    let now = start;
    for (let step = 0; step < 20; step++) {
      await sleep(100);
      now = await this.evaluate(place);
      if (step > (now === start ? 9 : 1) && now === before) break;
      before = now;
    }
    return `Scrolled to ${now}`;
  }

  private async evaluate(code: string): Promise<string> {
    const options = { awaitPromise: true, returnByValue: true, userGesture: true, replMode: true };
    const work = this.steps.send<Evaluated>("Runtime.evaluate", { expression: code, ...options });
    const { result, exceptionDetails } = await within(CODE_MS, work, "The code did not end in time.").catch(
      async (error) => {
        this.steps.queue.check();
        await this.steps.unstick();
        throw error;
      },
    );
    if (exceptionDetails) {
      const { exception, text } = exceptionDetails;
      throw new Error(cut(exception?.description ?? (exception ? `${text} ${String(exception.value)}` : text)));
    }
    const { value, description, type } = result;
    if (value === undefined) return description ?? type;
    return cut(typeof value === "string" ? value : JSON.stringify(value, null, 2));
  }

  /** Tells the page to have this size, drawn smaller if it does not fit; without a size it gets the real one back. */
  private async resize(size: Size | null): Promise<void> {
    this.page.emulated = size;
    if (size) this.page.contents.setZoomFactor(1);
    await this.steps.send(...this.screen());
    await sleep(200);
  }

  /** The place of the page has another size. This belongs to no order, and a page that hangs must not keep it waiting. */
  async fit(): Promise<void> {
    if (this.page.emulated) await within(FIT_MS, this.steps.raw(...this.screen())).catch(() => undefined);
  }

  private screen(): [method: string, params: Record<string, unknown>] {
    const { emulated } = this.page;
    if (!emulated) return ["Emulation.clearDeviceMetricsOverride", {}];
    const settings = { ...emulated, deviceScaleFactor: 0, mobile: false, scale: this.scale() };
    return ["Emulation.setDeviceMetricsOverride", settings];
  }

  private scale(): number {
    const { emulated, view } = this.page;
    if (!emulated) return 1;
    const { width, height } = view.getBounds();
    return Math.min(1, width / emulated.width, height / emulated.height);
  }

  private async size(): Promise<Size> {
    const { cssLayoutViewport } = await this.steps.send<{
      cssLayoutViewport: { clientWidth: number; clientHeight: number };
    }>("Page.getLayoutMetrics");
    const { width, height } = this.page.emulated ?? this.page.view.getBounds();
    // A document that is just being loaded has no size yet.
    return { width: cssLayoutViewport.clientWidth || width, height: cssLayoutViewport.clientHeight || height };
  }

  private known(ref: number): void {
    if (!this.refs.has(ref))
      throw new Error(`There is no element ${ref} on this page. Use \`read\` to get the numbers.`);
  }

  private async point({ ref, x, y }: Target): Promise<Point> {
    if (ref === undefined) {
      if (x === undefined || y === undefined) throw new Error("Name an element by `ref` or a point by `x` and `y`.");
      return { x, y };
    }
    this.known(ref);
    const { steps } = this;
    await steps.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: ref });
    const { quads } = await steps.send<{ quads: number[][] }>("DOM.getContentQuads", { backendNodeId: ref });
    const quad = quads.at(0);
    if (!quad) throw new Error(`Element ${ref} is not visible.`);
    return { x: (quad[0] + quad[4]) / 2, y: (quad[1] + quad[5]) / 2 };
  }

  private mouse(type: string, { x, y }: Point, more: Record<string, unknown> = {}): Record<string, unknown> {
    // The protocol counts in dots of the drawn page.
    const scale = this.scale();
    return { type, x: x * scale, y: y * scale, ...more };
  }
}
