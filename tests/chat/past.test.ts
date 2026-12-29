import { describe, expect, it, vi } from "vitest";
import { FIRST_ITEMS, type Loaded, MORE_ITEMS, Past } from "../../src/main/chat/past";
import type { ChatItem } from "../../src/shared/types";

const items = (prefix: string, count: number): ChatItem[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, type: "text", text: "x" }));
const ids = (list: ChatItem[]) => list.map(({ id }) => id);
const begin = (past: Past, loaded: Loaded) => ({ items: past.begin(loaded) });

describe("the older part of a conversation", () => {
  it("is nothing if all of it is shown", async () => {
    const past = new Past();
    const chat = begin(past, { items: items("a", FIRST_ITEMS) });
    expect(chat.items).toHaveLength(FIRST_ITEMS);
    expect(past.isLeft).toBe(false);
    expect(await past.show(chat)).toEqual([]);
  });

  it("comes in parts, in the order of the conversation, up to its beginning", async () => {
    const past = new Past();
    const all = items("a", FIRST_ITEMS + MORE_ITEMS + 5);
    const chat = begin(past, { items: all, earlier: async () => ({ items: items("b", 3) }) });
    expect(ids(chat.items)).toEqual(ids(all.slice(-FIRST_ITEMS)));
    const sizes = [];
    while (past.isLeft) sizes.push((await past.show(chat)).length);
    expect(sizes).toEqual([MORE_ITEMS, 5, 3]);
    expect(ids(chat.items)).toEqual(ids([...items("b", 3), ...all]));
  });

  it("does not repeat what was kept over a compaction, and passes over parts that have nothing else", async () => {
    const past = new Past();
    const first = async (): Promise<Loaded> => ({ items: items("b", 2) });
    const kept = async (): Promise<Loaded> => ({ items: items("a", 2), earlier: first });
    const chat = begin(past, { items: items("a", 2), earlier: kept });
    expect(ids(await past.show(chat))).toEqual(["b0", "b1"]);
    expect(ids(chat.items)).toEqual(["b0", "b1", "a0", "a1"]);
  });

  it("is read once for two requests, and again after a failure", async () => {
    const past = new Past();
    const earlier = vi.fn(async (): Promise<Loaded> => ({ items: items("b", 1) }));
    earlier.mockRejectedValueOnce(new Error("in use"));
    const chat = begin(past, { items: items("a", 1), earlier });
    await expect(past.show(chat)).rejects.toThrow("in use");
    expect(past.isLeft).toBe(true);
    const [one, other] = await Promise.all([past.show(chat), past.show(chat)]);
    expect(ids(one)).toEqual(["b0"]);
    expect(other).toBe(one);
    expect(earlier).toHaveBeenCalledTimes(2);
  });

  it("takes a hidden item that the agent tells again, and leaves the others to the window", async () => {
    const past = new Past();
    const chat = begin(past, { items: items("a", FIRST_ITEMS + 1) });
    expect(past.takes({ id: "a0", type: "text", text: "new" })).toBe(true);
    expect(past.takes({ id: "a1", type: "text", text: "new" })).toBe(false);
    expect(await past.show(chat)).toEqual([{ id: "a0", type: "text", text: "new" }]);
  });

  it("does not come into a conversation that has begun anew meanwhile", async () => {
    const past = new Past();
    let answer: (loaded: Loaded) => void = () => undefined;
    const earlier = () => new Promise<Loaded>((resolve) => (answer = resolve));
    const chat = begin(past, { items: items("a", 1), earlier });
    const shown = past.show(chat);
    past.clear();
    chat.items = [];
    answer({ items: items("b", 1) });
    expect(await shown).toEqual([]);
    expect(chat.items).toEqual([]);
    expect(past.isLeft).toBe(false);
  });
});
