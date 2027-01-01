import { expect, it, vi } from "vitest";

vi.hoisted(() => {
  const media = { matches: false, addEventListener: () => undefined, removeEventListener: () => undefined };
  Object.assign(globalThis, { window: { matchMedia: () => media, ade: { on: () => undefined, host: "win" } } });
});

import { groupRuns } from "../../src/renderer/chat/groups";
import { pageHeight, pageIn } from "../../src/renderer/chat/page-style";
import { describeTool, groupTools } from "../../src/renderer/chat/tools";
import { DEFAULT_SETTINGS, THEMES } from "../../src/shared/defaults";
import { setLanguage } from "../../src/shared/texts";
import type { ChatItem } from "../../src/shared/types";

setLanguage("en");

const action = (id: string, name: string, more = {}): ChatItem => ({
  ...{ id, type: "tool", name, input: {}, status: "done" },
  ...more,
});
const PAGE = "mcp__ade-chat__show_page";

it("never folds what an agent shows to the user, also that of a subagent", () => {
  const items = [action("a", "Bash"), action("b", "Bash"), action("p", PAGE), action("c", "Bash")];
  expect(groupRuns(items, false).map(({ id }) => id)).toEqual(["a", "p", "c"]);
  const { top, nested } = groupTools([
    action("sub", "Task"),
    action("x", "Bash", { parentId: "sub" }),
    action("q", PAGE, { parentId: "sub" }),
    action("failed", PAGE, { parentId: "sub", status: "error" }),
  ]);
  expect(top.map(({ id }) => id)).toEqual(["sub", "q"]);
  expect(nested.get("sub")?.map(({ id }) => id)).toEqual(["x", "failed"]);
});

it("names the action while it is under way or has failed", () => {
  expect(describeTool(PAGE, { html: "<p>", title: "Sales" }, "/p")).toEqual({
    title: "Page in the chat",
    detail: "Sales",
  });
  const picture = describeTool("ade-chat_show_picture", { path: "a.png" }, "/p");
  expect(picture).toEqual({ title: "Picture in the chat", detail: "a.png" });
});

it("gives a page the colours and the font of the chat in front of its own text", () => {
  const [theme] = THEMES;
  const page = pageIn("<!doctype html><p>1</p>", theme, { ...DEFAULT_SETTINGS, chatFontSize: 17 });
  expect(page.startsWith("<!doctype html><style>:root{color-scheme:")).toBe(true);
  expect(page).toContain(`--background:${theme.colors.background};`);
  expect(page).toContain("font:17px/1.5 ");
  expect(page.endsWith("</style><!doctype html><p>1</p>")).toBe(true);
});

it("keeps the height of a page within what fits into a chat", () => {
  expect([undefined, "high", Number.NaN, 5, 300.4, 9000].map(pageHeight)).toEqual([400, 400, 400, 80, 300, 1000]);
});
