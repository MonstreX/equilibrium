/** Sends a command of the DevTools protocol. */
export type Send = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;

/** A part of the page as the user sees it, in its own units. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A frame with a page of another site, and where it is drawn. */
export interface Frame {
  site: string;
  boxes: Box[];
}

/** What is known about such a frame before it is looked for. */
export type Strange = Pick<Frame, "site"> & { url: string };

interface FrameTree {
  frame: { id: string; url: string };
  childFrames?: FrameTree[];
}

interface Target {
  targetId: string;
  type: string;
  url: string;
  /** The target with the page around. */
  parentId?: string;
}

/** Nobody knows where such a frame is, so it may be under everything. */
const EVERYWHERE: Box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };

function toBox(quad: number[]): Box {
  const across = [quad[0], quad[2], quad[4], quad[6]];
  const down = [quad[1], quad[3], quad[5], quad[7]];
  return {
    ...{ left: Math.min(...across), top: Math.min(...down) },
    ...{ right: Math.max(...across), bottom: Math.max(...down) },
  };
}

/** The protocol tells the part after `#` apart. */
const isAt = (url: string, frame: Strange): boolean => url.split("#")[0] === frame.url.split("#")[0];

const inside = (tree: FrameTree): FrameTree["frame"][] =>
  (tree.childFrames ?? []).flatMap((child) => [child.frame, ...inside(child)]);

/** The frame itself and the ones around it, up to the page; `null` if it belongs to another page. */
function pathOf(target: Target, targets: Map<string, Target>, page: string): string[] | null {
  const path: string[] = [];
  for (let one: Target | undefined = target; one; one = targets.get(one.parentId ?? "")) {
    path.push(one.targetId);
    if (one.parentId === page) return path;
  }
  return null;
}

/** The first frame of the path that stands in the page itself: the rest is drawn within it. */
async function boxesOf(send: Send, path: string[]): Promise<Box[]> {
  for (const frameId of path) {
    try {
      const { backendNodeId } = await send<{ backendNodeId: number }>("DOM.getFrameOwner", { frameId });
      const { quads } = await send<{ quads: number[][] }>("DOM.getContentQuads", { backendNodeId });
      return quads.map(toBox);
    } catch {
      // The page has no element for a frame within a frame of another process.
    }
  }
  return [EVERYWHERE];
}

/**
 * Finds these frames by their addresses. Those that share a process with the page are in its tree, the others are targets
 * of their own. One that is found in neither way is told to be everywhere.
 */
export async function findFrames(send: Send, strange: Strange[]): Promise<Frame[]> {
  const { frameTree } = await send<{ frameTree: FrameTree }>("Page.getFrameTree");
  const { targetInfos } = await send<{ targetInfos: Target[] }>("Target.getTargets");
  const targets = new Map(targetInfos.filter(({ type }) => type === "iframe").map((one) => [one.targetId, one]));
  const known = [
    ...inside(frameTree).map(({ id, url }) => ({ url, path: [id] })),
    ...[...targets.values()].flatMap((one) => {
      const path = pathOf(one, targets, frameTree.frame.id);
      return path ? [{ url: one.url, path }] : [];
    }),
  ];
  const frames: Frame[] = [];
  for (const one of strange) {
    const places = known.filter(({ url }) => isAt(url, one));
    if (places.length === 0) frames.push({ site: one.site, boxes: [EVERYWHERE] });
    for (const { path } of places) frames.push({ site: one.site, boxes: await boxesOf(send, path) });
  }
  return frames;
}

export const covers = ({ left, top, right, bottom }: Box, { x, y }: { x: number; y: number }): boolean =>
  x >= left && x <= right && y >= top && y <= bottom;

/** Whether something of it can be seen. A dot that counts visitors shows nothing. */
export const isSeen = ({ left, top, right, bottom }: Box, { width, height }: { width: number; height: number }) =>
  right - left > 2 && bottom - top > 2 && right > 0 && bottom > 0 && left < width && top < height;
