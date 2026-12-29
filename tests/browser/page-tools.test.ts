import { describe, expect, it } from "vitest";
import { keyEvents } from "../../src/main/pages/keys";
import { type AxNode, outline } from "../../src/main/pages/outline";

describe("outline", () => {
  const node = (nodeId: string, role: string, name: string, more: Partial<AxNode> = {}): AxNode => ({
    ...{ nodeId, role: { value: role }, name: { value: name }, backendDOMNodeId: Number(nodeId) },
    ...more,
  });

  it("shows texts and numbers the elements to act on", () => {
    const { text, refs } = outline([
      node("1", "RootWebArea", "Shop", { childIds: ["2", "3", "6"] }),
      node("2", "heading", "Goods", { parentId: "1", properties: [{ name: "level", value: { value: 1 } }] }),
      node("3", "generic", "", { parentId: "1", childIds: ["4"], ignored: true }),
      node("4", "button", "Buy now", { parentId: "3", childIds: ["5"] }),
      node("5", "StaticText", "Buy now", { parentId: "4" }),
      node("6", "textbox", "Name", { parentId: "1", value: { value: "Anna" } }),
    ]);
    expect(text).toBe('heading "Goods" level=1\nbutton [4] "Buy now"\ntextbox [6] "Name" value="Anna"');
    expect([...refs]).toEqual([4, 6]);
  });

  it("says when the page is too long", () => {
    const items = Array.from({ length: 2000 }, (_, index) =>
      node(String(index + 2), "paragraph", "x".repeat(50), { parentId: "1" }),
    );
    const { text } = outline([node("1", "RootWebArea", "", { childIds: items.map(({ nodeId }) => nodeId) }), ...items]);
    expect(text.length).toBeLessThan(45_000);
    expect(text).toContain("The page is longer");
  });
});

describe("keyEvents", () => {
  it("types letters and sends combinations as commands", () => {
    expect(keyEvents("a")).toMatchObject([{ type: "keyDown", key: "a", text: "a" }, { type: "keyUp" }]);
    expect(keyEvents("Control+a")[0]).toMatchObject({ type: "rawKeyDown", modifiers: 2, code: "KeyA" });
    expect(keyEvents("Control+a")[0]).not.toHaveProperty("text");
    expect(keyEvents("Shift+a")[0]).toMatchObject({ type: "keyDown", key: "A", text: "A", code: "KeyA", modifiers: 8 });
    expect(keyEvents("Shift+2")[0]).toMatchObject({ key: "@", text: "@", code: "Digit2" });
    expect(keyEvents("Shift+Enter")[0]).toMatchObject({ key: "Enter", text: "\r" });
    expect(keyEvents("Shift+Tab")[0]).toMatchObject({ key: "Tab", modifiers: 8 });
    expect(keyEvents("Control+Shift+a")[0]).toMatchObject({ type: "rawKeyDown", key: "A", modifiers: 10 });
    expect(() => keyEvents("Hyper+a")).toThrow("Unknown modifier");
    expect(() => keyEvents("constructor")).toThrow("Unknown key");
  });
});
