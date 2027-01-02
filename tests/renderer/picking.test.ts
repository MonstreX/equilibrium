import { expect, it, vi } from "vitest";
import { line, shortName } from "../../src/main/pages/element";
import type { PickedElement } from "../../src/shared/picked";
import { plainAddress } from "../../src/shared/sites";
import type { Tab } from "../../src/shared/types";

vi.stubGlobal("window", { ade: { invoke: vi.fn(), on: () => undefined } });
const { nextNumber, withPicked } = await import("../../src/renderer/browser/picked-text");
const { chatOf } = await import("../../src/renderer/chat/last-shown");
const { newestOnly } = await import("../../src/renderer/newest");

const buy: PickedElement = {
  ...{ name: "button.buy", selector: "div:nth-child(2) > button.buy", role: "button", text: "Add to cart" },
  ...{ url: "http://localhost:3000/shop", width: 120, height: 36 },
  image: { mediaType: "image/png", base64: "" },
};

it("writes an element after what is in the field, with its own words only in the quote", () => {
  expect(withPicked("Please:", 1, buy, " make it\n wider ")).toBe(
    "Please:\n\n1. button.buy on http://localhost:3000/shop: make it wider\n" +
      "> selector: div:nth-child(2) > button.buy\n> size 120×36, role button, text “Add to cart”\n\n",
  );
  expect(withPicked("", 2, { ...buy, role: "", text: "", frame: "http://localhost:3000/inner" }, "")).toBe(
    "2. button.buy on http://localhost:3000/shop\n> selector: div:nth-child(2) > button.buy\n" +
      "> in a frame with http://localhost:3000/inner\n> size 120×36\n\n",
  );
});

it("goes on with the numbers of the message, and not with those of other lists", () => {
  expect(nextNumber("7. something else\n8. and this")).toBe(1);
  const one = withPicked("", 1, buy, "");
  expect(nextNumber(one)).toBe(2);
  expect(nextNumber(withPicked(one, 2, buy, "smaller"))).toBe(3);
});

it("takes the chat that was seen last in the project, else its last one", () => {
  const tab = (id: string, kind: string, projectId = "p") => ({ id, kind, projectId }) as Tab;
  const tabs = [tab("a", "chat"), tab("b", "chat"), tab("t", "terminal"), tab("other", "chat", "q")];
  expect(chatOf({ tabs }, "p", "a")?.id).toBe("a");
  expect(chatOf({ tabs }, "p", "closed")?.id).toBe("b");
  expect(chatOf({ tabs }, "p", "other")?.id).toBe("b");
  expect(chatOf({ tabs }, "empty")).toBeUndefined();
});

it("names an element shortly and keeps the words of a page in one line", () => {
  expect(shortName({ nodeName: "BUTTON", attributes: ["type", "class", "class", " buy big"] })).toBe("button.buy");
  expect(shortName({ nodeName: "DIV", attributes: ["class", "a", "id", "cart"] })).toBe("div#cart");
  expect(shortName({ nodeName: "MAIN" })).toBe("main");
  expect(line("one\n> two\u2028three\u0007", 300)).toBe("one > two three");
  expect(line("x".repeat(400), 300)).toHaveLength(301);
});

it("tells an address without what may be a secret", () => {
  expect(plainAddress("https://me:word@shop.example/cart?token=1#top")).toBe("https://shop.example/cart");
  expect(plainAddress("http://localhost:3000/shop?page=2#top")).toBe("http://localhost:3000/shop?page=2");
  expect(plainAddress("data:text/html,secret")).toBe("data:");
  expect(plainAddress("no address")).toBe("");
});

it("asks only for the newest of what came during an answer", async () => {
  const asked: number[] = [];
  const ends: (() => void)[] = [];
  const ask = newestOnly<number>((value) => {
    asked.push(value);
    return new Promise((done) => ends.push(done));
  });
  const first = ask(1);
  ask(2);
  ask(3);
  ends[0]();
  await vi.waitFor(() => expect(asked).toEqual([1, 3]));
  ends[1]();
  await first;
  expect(asked).toEqual([1, 3]);
});
