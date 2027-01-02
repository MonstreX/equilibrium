import type { PickedBox, PickedElement, PickView } from "@shared/picked";
import { plainAddress } from "@shared/sites";
import { t } from "@shared/texts";
import { within } from "@shared/waits";
import { type NativeImage, nativeImage } from "electron";
import type { Size } from "../browser/orders";
import { FACTS, line, MOVE, NAME_LIMIT, type Node, shortName, WHOLE } from "./element";
import type { Page } from "./page";
import { Steps } from "./steps";

const ASK_MS = 5000;
const TEXT_LIMIT = 300;
const SELECTOR_LIMIT = 500;
/** Room around an element in its picture; something tiny says nothing without what stands around it. */
const MARGIN = 6;
const TINY = 40;
const TINY_MARGIN = 24;
/** Longer sides are made smaller by the models anyway. */
const MAX_SIDE = 1600;
/** Roles that say nothing. */
const PLAIN = new Set(["generic", "none", "presentation"]);
/** Objects of the page that are kept for a moment, and the world in which they are asked. */
const OWN = "picking";

interface Evaluated {
  result: { objectId?: string; value?: unknown };
  exceptionDetails?: object;
}

interface Point {
  x: number;
  y: number;
}

/** Lets the user choose elements of a page over a picture of it. The page itself does not learn of it. */
export class Picking {
  private readonly steps: Steps;
  /** An agent may have left the protocol there, for the size of another screen. */
  private readonly attachedBefore: boolean;
  private size: Size = { width: 0, height: 0 };
  private shot: NativeImage | undefined;
  /** The elements that have been shown, as they stand in the picture, and which of them have been taken. */
  private readonly seen = new Map<number, { frameId: string; box: PickedBox }>();
  private readonly taken = new Set<number>();
  private ended = false;

  constructor(
    private readonly page: Page,
    /** Another page stands there now, or none. */
    private readonly gone: () => void,
  ) {
    const { contents } = page;
    this.steps = new Steps(page);
    this.attachedBefore = contents.debugger.isAttached();
    contents.on("did-start-navigation", this.goes);
    contents.on("render-process-gone", this.gone);
    contents.on("destroyed", this.gone);
  }

  private readonly goes = ({ isMainFrame, isSameDocument }: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (isMainFrame && !isSameDocument) this.gone();
  };

  async begin(): Promise<PickView> {
    const { contents } = this.page;
    if (!this.attachedBefore) {
      try {
        contents.debugger.attach("1.3");
      } catch {
        throw new Error(t().picking.refused);
      }
    }
    await this.ask("DOM.enable");
    return this.look();
  }

  /** The element at a point of the picture; `null` where there is only the page itself. */
  async at({ x, y }: Point): Promise<PickedBox | null> {
    try {
      const { node, frameId } = await this.find({ x, y });
      const box = await this.boxOf(node);
      this.seen.set(node.backendNodeId, { frameId, box });
      return box;
    } catch {
      // Nothing is there, or not any more.
      return null;
    }
  }

  /** Moves what is under this point, as the wheel of a mouse would. */
  async scroll(point: Point, right: number, down: number): Promise<PickView> {
    const { backendNodeId, frameId } = await this.hit(point);
    const element = await this.resolve(backendNodeId, frameId).catch(() => undefined);
    if (element) await this.call(element, MOVE, [right, down]);
    return this.look();
  }

  async take(element: number): Promise<PickedElement> {
    const known = this.seen.get(element);
    if (!known) throw new Error(t().picking.gone);
    const { frameId, box } = known;
    const { name, width, height } = box;
    try {
      const objectId = await this.resolve(element, frameId);
      const { value } = await this.call(objectId, FACTS, [], true);
      const facts = value as { selector: string; text: string };
      const { role, label } = await this.spoken(element);
      const url = this.page.contents.getURL();
      const frame = await this.frameUrl(frameId);
      const image = this.cut(box);
      this.taken.add(element);
      return {
        ...{ name, role, selector: line(facts.selector, SELECTOR_LIMIT), text: line(label || facts.text, TEXT_LIMIT) },
        ...{ url: plainAddress(url), width, height, image },
        ...(frame && { frame: plainAddress(frame) }),
      };
    } catch (error) {
      console.error(`An element of a page: ${(error as Error).message}`);
      throw new Error(t().picking.gone);
    }
  }

  /** Leaves the page as it was. `driven`: an agent takes it over together with the protocol. */
  end(driven = false): void {
    if (this.ended) return;
    this.ended = true;
    const { contents } = this.page;
    contents.off("did-start-navigation", this.goes);
    contents.off("render-process-gone", this.gone);
    contents.off("destroyed", this.gone);
    if (driven || contents.isDestroyed() || !contents.debugger.isAttached()) return;
    if (this.attachedBefore) this.steps.raw("DOM.disable").catch(() => undefined);
    else contents.debugger.detach();
  }

  private async look(): Promise<PickView> {
    const { emulated, view, contents } = this.page;
    const zoom = contents.getZoomFactor();
    const bounds = view.getBounds();
    const scale = emulated ? Math.min(1, bounds.width / emulated.width, bounds.height / emulated.height) : zoom;
    const { width, height } = emulated ?? { width: bounds.width / zoom, height: bounds.height / zoom };
    this.size = { width, height };
    const picture = await this.steps.picture().catch(() => {
      throw new Error(t().picking.noPicture);
    });
    if (this.ended) throw new Error(t().picking.gone);
    this.shot = nativeImage.createFromBuffer(Buffer.from(picture, "base64"));
    // The others stand elsewhere in this picture, and are shown again before they are taken.
    for (const element of [...this.seen.keys()]) if (!this.taken.has(element)) this.seen.delete(element);
    const places: PickedBox[] = [];
    for (const element of this.taken) {
      const place = this.ask<{ node: Node }>("DOM.describeNode", { backendNodeId: element });
      const box = await place.then(({ node }) => this.boxOf(node)).catch(() => undefined);
      const known = this.seen.get(element);
      if (!box || !known) continue;
      this.seen.set(element, { ...known, box });
      places.push(box);
    }
    return { picture, width, height, scale, places };
  }

  private async find(point: Point): Promise<{ node: Node; frameId: string }> {
    const { backendNodeId, frameId } = await this.hit(point);
    const { objectId } = await this.call(await this.resolve(backendNodeId, frameId), WHOLE, []);
    if (!objectId) throw new Error("There is only the page itself.");
    const { node } = await this.ask<{ node: Node }>("DOM.describeNode", { objectId });
    return { node, frameId };
  }

  /** What is drawn at a point. The protocol counts from the beginning of the document. */
  private async hit({ x, y }: Point): Promise<{ backendNodeId: number; frameId: string }> {
    if (x > this.size.width || y > this.size.height) throw new Error("This point is outside of the page.");
    const { cssVisualViewport: seen } = await this.ask<{ cssVisualViewport: { pageX: number; pageY: number } }>(
      "Page.getLayoutMetrics",
    );
    const place = { x: Math.round(x + seen.pageX), y: Math.round(y + seen.pageY) };
    return this.ask("DOM.getNodeForLocation", place);
  }

  private async resolve(backendNodeId: number, frameId: string): Promise<string> {
    const executionContextId = await this.world(frameId);
    const { object } = await this.ask<{ object: { objectId?: string } }>("DOM.resolveNode", {
      ...{ backendNodeId, executionContextId, objectGroup: OWN },
    });
    if (!object.objectId) throw new Error("This element cannot be asked.");
    return object.objectId;
  }

  /** The same one every time for a frame. */
  private async world(frameId: string): Promise<number> {
    const options = { frameId, worldName: OWN };
    const { executionContextId } = await this.ask<{ executionContextId: number }>("Page.createIsolatedWorld", options);
    return executionContextId;
  }

  private async call(objectId: string, code: string, values: unknown[], returnByValue = false) {
    const { result, exceptionDetails } = await this.ask<Evaluated>("Runtime.callFunctionOn", {
      ...{ objectId, functionDeclaration: code, returnByValue, objectGroup: OWN },
      arguments: values.map((value) => ({ value })),
    });
    if (exceptionDetails) throw new Error("The element did not answer.");
    return result;
  }

  private async boxOf(node: Node): Promise<PickedBox> {
    const { backendNodeId: element } = node;
    const { model } = await this.ask<{ model: { border: number[] } }>("DOM.getBoxModel", { backendNodeId: element });
    const { border } = model;
    const [across, down] = [0, 1].map((odd) => border.filter((_value, index) => index % 2 === odd));
    const [x, y] = [Math.min(...across), Math.min(...down)];
    const [width, height] = [Math.max(...across) - x, Math.max(...down) - y];
    return { element, name: shortName(node), x, y, width: Math.round(width), height: Math.round(height) };
  }

  /** What a screen reader says. The value of a field is another part of the answer, and nobody reads it here. */
  private async spoken(backendNodeId: number): Promise<{ role: string; label: string }> {
    const options = { backendNodeId, fetchRelatives: false };
    const { nodes } = await this.ask<{ nodes: { role?: { value?: unknown }; name?: { value?: unknown } }[] }>(
      ...(["Accessibility.getPartialAXTree", options] as const),
    );
    const role = line(nodes.at(0)?.role?.value, NAME_LIMIT);
    return { role: PLAIN.has(role) ? "" : role, label: line(nodes.at(0)?.name?.value, TEXT_LIMIT) };
  }

  /** `undefined` for the page itself. */
  private async frameUrl(frameId: string): Promise<string | undefined> {
    interface Tree {
      frame: { id: string; url: string };
      childFrames?: Tree[];
    }
    const { frameTree } = await this.ask<{ frameTree: Tree }>("Page.getFrameTree");
    const inside = ({ childFrames = [] }: Tree): Tree["frame"][] =>
      childFrames.flatMap((child) => [child.frame, ...inside(child)]);
    return inside(frameTree).find(({ id }) => id === frameId)?.url;
  }

  /** The element out of the picture the user sees, with a little of what is around it. */
  private cut({ x, y, width, height }: { x: number; y: number } & Size): PickedElement["image"] {
    const { shot, size } = this;
    if (!shot) throw new Error("There is no picture.");
    const margin = Math.min(width, height) < TINY ? TINY_MARGIN : MARGIN;
    const [left, top] = [Math.max(0, x - margin), Math.max(0, y - margin)];
    const right = Math.min(size.width, x + width + margin);
    const bottom = Math.min(size.height, y + height + margin);
    if (right - left < 1 || bottom - top < 1) throw new Error("The element is out of sight.");
    const dots = shot.getSize().width / size.width;
    const [from, to] = [Math.floor(left * dots), Math.floor(top * dots)];
    const piece = shot.crop({
      ...{ x: from, y: to },
      width: Math.min(shot.getSize().width - from, Math.ceil((right - left) * dots)),
      height: Math.min(shot.getSize().height - to, Math.ceil((bottom - top) * dots)),
    });
    const now = piece.getSize();
    const share = Math.min(1, MAX_SIDE / Math.max(now.width, now.height));
    const fitting = share < 1 ? piece.resize({ width: Math.round(now.width * share), quality: "best" }) : piece;
    return { mediaType: "image/png", base64: fitting.toPNG().toString("base64") };
  }

  private ask<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (this.ended) return Promise.reject(new Error(t().picking.gone));
    return within(ASK_MS, this.steps.raw<T>(method, params));
  }
}
