import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { ShownPages } from "../../src/main/chat/shown-pages";
import { ShownPageDesk } from "../../src/main/ipc/shown-pages";
import { removeTab } from "../../src/main/ipc/tabs";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem, PageTab } from "../../src/shared/types";
import { place } from "../browser/stage";

setLanguage("en");

const here = place();
const shown = (id: string, input: Record<string, unknown>, more = {}): ChatItem =>
  ({ id, type: "tool", name: "mcp__ade-chat__show_page", status: "done", input, ...more }) as ChatItem;
const items = [
  shown("a", { html: "<p>One</p>", title: "First" }),
  shown("same", { html: "<p>One</p>" }),
  shown("b", { html: "<p>Two</p>" }),
  shown("failed", { html: "<p>Three</p>" }, { status: "error" }),
  { id: "text", type: "text", text: "words" } as ChatItem,
];
let folder: string;
let desk: ShownPageDesk;
const { openPage, readPage } = {
  openPage: async (item: string) => (await desk.handlers().openPage("agent", item)) as PageTab,
  readPage: (tab: string) => desk.handlers().readPage(tab),
};

beforeEach(() => {
  folder = join(here.root, "data", "pages");
  desk = new ShownPageDesk(here.store, new ShownPages(folder), async () => items);
});

it("opens a page in a tab with its name, and the same one only once", async () => {
  const tab = await openPage("a");
  expect(tab).toMatchObject({ kind: "page", title: "First" });
  expect(await readPage(tab.id)).toBe("<p>One</p>");
  expect((await openPage("same")).id).toBe(tab.id);
  expect((await openPage("b")).title).toBe("Page of the agent");
  expect(here.store.state.tabs.filter(({ kind }) => kind === "page")).toHaveLength(2);
});

it("refuses what shows no page", async () => {
  for (const item of ["text", "failed", "gone"]) await expect(openPage(item)).rejects.toThrow("not there any more");
  expect(await readPage("agent")).toBeNull();
  expect(existsSync(folder)).toBe(false);
});

it("keeps a page as long as there is a tab with it", async () => {
  const [one, two] = [await openPage("a"), await openPage("b")];
  removeTab(here.store, one.id);
  await desk.tidy();
  expect(readdirSync(folder)).toEqual([`${two.file}.html`]);
  // One that is opened at the same moment is no leftover.
  const [again] = await Promise.all([openPage("a"), desk.tidy()]);
  expect(await readPage(again.id)).toBe("<p>One</p>");
});

it("deletes at the start what a failure has left, and says when a page is gone", async () => {
  const tab = await openPage("a");
  writeFileSync(join(folder, "half.tmp"), "x");
  writeFileSync(join(folder, `${"0".repeat(40)}.html`), "x");
  await new ShownPageDesk(here.store, new ShownPages(folder), async () => []).tidy();
  expect(readdirSync(folder)).toEqual([`${tab.file}.html`]);
  here.store.update((state) => {
    for (const one of state.tabs) if (one.kind === "page") one.file = "f".repeat(40);
  });
  expect(await readPage(tab.id)).toBeNull();
});
