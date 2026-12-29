import { expect, it, vi } from "vitest";
import { Looks } from "../../src/main/chat/looks";
import type { Loaded } from "../../src/main/chat/past";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem } from "../../src/shared/types";

setLanguage("en");

const items = (prefix: string, count: number): ChatItem[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index}`, type: "text", text: "x" }));

it("shows the end of a conversation, and what is before it piece by piece", async () => {
  const looks = new Looks();
  const all = items("a", 900);
  const older = vi.fn(async (): Promise<Loaded> => ({ items: items("b", 2) }));
  const look = await looks.into("1", async () => ({ items: all, earlier: older, problem: "partly" }));
  expect(look).toEqual({ items: all.slice(-300), hasEarlier: true, problem: "partly" });
  const parts = [look.items];
  for (let left = true; left; ) {
    const { items, hasEarlier } = await looks.earlier("1");
    parts.unshift(items);
    left = hasEarlier;
  }
  expect(parts.map(({ length }) => length)).toEqual([2, 100, 500, 300]);
  expect(parts.flat()).toEqual([...items("b", 2), ...all]);
});

it("keeps only the last look, also if an earlier one is read later", async () => {
  const looks = new Looks();
  let finish: (loaded: Loaded) => void = () => undefined;
  const slow = looks.into("1", () => new Promise((resolve) => (finish = resolve)));
  await looks.into("2", async () => ({ items: items("b", 400) }));
  finish({ items: items("a", 400) });
  await slow;
  expect(await looks.earlier("1")).toEqual({ items: [], hasEarlier: false });
  // Nobody forgets what another look is about.
  looks.away("1");
  expect((await looks.earlier("2")).items).toHaveLength(100);
  await looks.into("3", async () => ({ items: items("c", 400) }));
  looks.away("3");
  expect(await looks.earlier("3")).toEqual({ items: [], hasEarlier: false });
});

it("says that there is no such conversation any more", async () => {
  await expect(new Looks().into("1", async () => null)).rejects.toThrow("This conversation is not there any more.");
});
