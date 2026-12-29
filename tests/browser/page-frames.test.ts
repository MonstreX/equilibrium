import { describe, expect, it, vi } from "vitest";
import { covers, findFrames, isSeen, type Send } from "../../src/main/pages/frames";
import { Queue } from "../../src/main/pages/queue";

const tree = (id: string, url: string, childFrames: object[] = []) => ({ frame: { id, url }, childFrames });
const target = (targetId: string, url: string, parentId: string) => ({ targetId, url, parentId, type: "iframe" });

/** A page whose elements for frames are at these places; a frame without one is unknown to the page itself. */
function page(frameTree: object, targetInfos: object[], places: Record<string, number[][]>): Send {
  const ids = Object.keys(places);
  return (async (method: string, params: Record<string, unknown> = {}) => {
    if (method === "Page.getFrameTree") return { frameTree };
    if (method === "Target.getTargets") return { targetInfos };
    if (method === "DOM.getContentQuads") return { quads: places[ids[Number(params.backendNodeId)]] };
    const backendNodeId = ids.indexOf(String(params.frameId));
    if (backendNodeId < 0) throw new Error("Frame with the given id does not belong to the target.");
    return { backendNodeId };
  }) as Send;
}
const square = (left: number, top: number, size: number) => [
  [left, top, left + size, top, left + size, top + size, left, top + size],
];
const strange = (...urls: string[]) => urls.map((url) => ({ url, site: new URL(url).host || "shop.com" }));
const box = (left: number, top: number, size: number) => ({ left, top, right: left + size, bottom: top + size });

describe("findFrames", () => {
  it("finds frames of the same process and of others, also deep ones and those that are not drawn", async () => {
    const send = page(
      tree("main", "http://localhost/", [tree("near", "http://b.shop.com/"), tree("own", "http://localhost/a")]),
      [
        target("far", "http://bank.com/x", "main"),
        target("local", "http://127.0.0.1/", "main"),
        target("deep", "http://deep.com/", "local"),
        target("hidden", "http://count.com/", "main"),
        // Of a page in another tab.
        target("foreign", "http://bank.com/", "elsewhere"),
      ],
      { near: square(0, 0, 10), far: square(100, 100, 50), local: square(300, 0, 20), hidden: [] },
    );
    const urls = ["http://b.shop.com/#part", "http://bank.com/x", "http://deep.com/", "http://count.com/"];
    expect(await findFrames(send, strange(...urls))).toEqual([
      { site: "b.shop.com", boxes: [box(0, 0, 10)] },
      { site: "bank.com", boxes: [box(100, 100, 50)] },
      { site: "deep.com", boxes: [box(300, 0, 20)] },
      { site: "count.com", boxes: [] },
    ]);
  });

  it("takes a frame it cannot find for one that is everywhere", async () => {
    const send = page(tree("main", "http://localhost/"), [target("lost", "http://lost.com/", "main")], {});
    const found = await findFrames(send, strange("http://lost.com/", "http://never.com/"));
    expect(found.map(({ site }) => site)).toEqual(["lost.com", "never.com"]);
    for (const { boxes } of found) {
      expect(covers(boxes[0], { x: 5, y: 5 })).toBe(true);
      expect(isSeen(boxes[0], { width: 10, height: 10 })).toBe(true);
    }
  });

  it("finds a document without an address of the web, and a lost one next to another of its site", async () => {
    const blob = "blob:http://shop.com/1-2";
    const send = page(tree("main", "http://localhost/"), [target("made", blob, "main")], { made: square(0, 0, 10) });
    const [made, lost] = await findFrames(send, [
      { url: blob, site: "shop.com" },
      { url: "http://shop.com/", site: "shop.com" },
    ]);
    expect(made).toEqual({ site: "shop.com", boxes: [box(0, 0, 10)] });
    expect(covers(lost.boxes[0], { x: 500, y: 500 })).toBe(true);
  });
});

it("tells what of a frame can be seen", () => {
  const view = { width: 100, height: 100 };
  expect(isSeen(box(90, 90, 50), view)).toBe(true);
  expect(isSeen(box(100, 0, 50), view)).toBe(false);
  expect(isSeen(box(0, -50, 50), view)).toBe(false);
  // A dot that counts visitors.
  expect(isSeen(box(10, 10, 1), view)).toBe(false);
  expect(covers(box(10, 10, 5), { x: 15, y: 10 })).toBe(true);
  expect(covers(box(10, 10, 5), { x: 16, y: 10 })).toBe(false);
});

describe("Queue", () => {
  const never = () => new Promise<never>(() => undefined);

  it("does one piece after another and ends a cancelled one at once", async () => {
    const queue = new Queue();
    const later = vi.fn();
    const stuck = queue.run("1", async () => {
      await queue.step(never());
      later();
    });
    const next = queue.run("2", async () => queue.busy);
    const settled = queue.after(async () => queue.busy);
    await vi.waitFor(() => expect(queue.busy).toBe(true));
    queue.cancel("1", new Error("taken"));
    await expect(stuck).rejects.toThrow("taken");
    expect(later).not.toHaveBeenCalled();
    expect(await next).toBe(true);
    expect(await settled).toBe(false);
  });

  it("does not begin a piece that was cancelled while it waited", async () => {
    const queue = new Queue();
    const work = vi.fn(async () => undefined);
    const stuck = queue.run("1", () => queue.step(never()));
    const waiting = queue.run("2", work);
    queue.cancelAll(new Error("closed"));
    await expect(stuck).rejects.toThrow("closed");
    await expect(waiting).rejects.toThrow("closed");
    expect(work).not.toHaveBeenCalled();
    // The mark belonged to those pieces only.
    await queue.run("3", work);
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("stops a piece between two of its steps", async () => {
    const queue = new Queue();
    const piece = queue.run("1", async () => {
      queue.cancel("1", new Error("taken"));
      queue.check();
    });
    await expect(piece).rejects.toThrow("taken");
  });
});
