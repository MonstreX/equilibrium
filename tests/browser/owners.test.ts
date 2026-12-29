import { beforeEach, describe, expect, it } from "vitest";
import { Owners, type Shown } from "../../src/main/pages/owners";

let owners: Owners;
beforeEach(() => {
  owners = new Owners();
});

let ids = 0;
const frame = (url: string, origin = "null", parent: Shown | null = null): Shown => ({
  ...{ url, origin, parent, frameTreeNodeId: ++ids },
  isDestroyed: () => false,
});
const LOCAL = "http://localhost:3000";
const SHOP = "http://shop.test";
const local = () => frame(`${LOCAL}/`, LOCAL);

describe("the page itself", () => {
  it("belongs to the site of its address or of its origin", () => {
    expect(owners.of(frame(""))).toBeNull();
    expect(owners.of(frame("about:blank"))).toBeNull();
    expect(owners.of(local())).toBeNull();
    expect(owners.of(frame(`${SHOP}/a`, "null"))).toBe("shop.test");
    expect(owners.of(frame("about:blank", SHOP))).toBe("shop.test");
    expect(owners.of(frame(`blob:${SHOP}/1`, SHOP))).toBe("shop.test");
    expect(owners.of(frame(`blob:${LOCAL}/1`, LOCAL))).toBeNull();
  });

  it("keeps the maker of a sealed document, also when it comes back later", () => {
    for (const url of [`${SHOP}/sealed`, "blob:null/1", `${LOCAL}/`, "blob:null/2", "blob:null/1", "blob:null/3"]) {
      owners.opened(frame(url), url);
    }
    expect(owners.of(frame("blob:null/1"))).toBe("shop.test");
    expect(owners.of(frame("blob:null/2"))).toBeNull();
    // The document that has come back has opened it.
    expect(owners.of(frame("blob:null/3"))).toBe("shop.test");
    owners.opened(frame("about:blank", SHOP), "about:blank");
    owners.opened(frame("blob:null/4"), "blob:null/4");
    expect(owners.of(frame("blob:null/4"))).toBe("shop.test");
  });

  it("is not trusted if one of its frames may have led it away", () => {
    owners.opened(local(), `${LOCAL}/`);
    owners.went(frame(`${SHOP}/`, SHOP, local()), `${SHOP}/`);
    owners.opened(frame("blob:null/5"), "blob:null/5");
    expect(owners.of(frame("blob:null/5"))).toMatch(/^blob:[\da-f]{16}$/);
  });
});

describe("a frame", () => {
  it("belongs to the frame around if it has no address and no origin", () => {
    const shop = frame(`${SHOP}/`, SHOP, local());
    expect(owners.of(frame("about:srcdoc", "null", shop))).toBe("shop.test");
    expect(owners.of(frame("about:srcdoc", "null", local()))).toBeNull();
    expect(owners.of(frame("about:blank", SHOP, local()))).toBe("shop.test");
  });

  it("shows a sealed document of the site that was there before", () => {
    const one = frame("data:text/html,a", "null", local());
    owners.went(one, `${SHOP}/viewer`);
    owners.went(one, one.url);
    expect(owners.of(one)).toBe("shop.test");
    // The page is left and comes back from the history: the frame is new and nothing else is told.
    owners.opened(local(), `${LOCAL}/other`);
    owners.opened(local(), `${LOCAL}/`);
    const back = frame("data:text/html,a#part", "null", local());
    owners.went(back, back.url);
    expect(owners.of(back)).toBe("shop.test");
    // It leads its frame on by itself.
    const next = { ...back, url: "data:text/html,next" };
    owners.went(next, next.url);
    expect(owners.of(next)).toBe("shop.test");
    // The page takes the frame for itself again.
    owners.went(next, `${LOCAL}/own`);
    const own = { ...back, url: "data:text/html,of the page" };
    owners.went(own, own.url);
    expect(owners.of(own)).toBeNull();
  });

  it("hands on the site also from an empty page of that site", () => {
    const blank = frame("about:blank", SHOP, local());
    owners.went(blank, blank.url);
    const next = { ...blank, url: "data:text/html,b", origin: "null" };
    owners.went(next, next.url);
    expect(owners.of(next)).toBe("shop.test");
  });

  it("shows a sealed document of the page or the frame around", () => {
    const own = frame("data:text/html,own", "null", local());
    owners.went(own, own.url);
    expect(owners.of(own)).toBeNull();
    const deep = frame("data:text/html,deep", "null", frame(`${SHOP}/`, SHOP, local()));
    owners.went(deep, deep.url);
    expect(owners.of(deep)).toBe("shop.test");
  });

  it("has no permission if its maker is not known, each document for itself", () => {
    const [one, two] = ["a", "b"].map((text) => owners.of(frame(`data:text/html,${text}`, "null", local())));
    expect(one).toMatch(/^data:[\da-f]{16}$/);
    expect(two).not.toBe(one);
  });

  it("is not told about when it is gone", () => {
    expect(owners.of(null)).toBeUndefined();
    expect(owners.of({ ...local(), isDestroyed: () => true })).toBeUndefined();
    const gone = Object.defineProperty(local(), "url", {
      get: () => {
        throw new Error("Render frame was disposed");
      },
    });
    expect(owners.of(gone)).toBeUndefined();
  });
});
