import { beforeEach, expect, it, vi } from "vitest";
import { type BrowserParts, MachineBrowser } from "../../src/main/machines/browser";
import { readTold } from "../../src/main/machines/told";

const parts = {
  // Of the tabs `box-…` and `far-…`; every other one is of this computer.
  ofTab: (tabId: string) => /^(box|far)-/.exec(tabId)?.[1],
  ofProject: (projectId: string) => /^(box|far)-/.exec(projectId)?.[1],
  ...{ tell: vi.fn(), perform: vi.fn(), cancel: vi.fn(), release: vi.fn(), changed: vi.fn() },
} satisfies BrowserParts;
let browser: MachineBrowser;
const look = (id: string, tabId: string) => ({ id, tabId, command: { do: "look" } });
const report = { report: { site: null, about: "" } };
const nobody = { driven: [], requests: [] };

beforeEach(() => {
  vi.clearAllMocks();
  browser = new MachineBrowser(parts);
});

it("gives an order to the page and its end to the server it came from", () => {
  expect(browser.receive("box", "browserOrder", look("1", "box-tab"))).toBe(true);
  expect(parts.perform).toHaveBeenCalledWith(look("1", "box-tab"));
  expect(browser.done("1", report)).toBe(true);
  expect(parts.tell).toHaveBeenCalledWith("box", "browserDone", "1", report);
  // The second end is none, and so is that of an order of this computer.
  expect(browser.done("1", report)).toBe(false);
  expect(browser.receive("box", "state", {})).toBe(false);
});

it.each([
  ["a tab of this computer", look("1", "own-tab")],
  ["a tab of another server", look("1", "far-tab")],
  ["an action nobody knows", { ...look("1", "box-tab"), command: { do: "format" } }],
  ["a size without end", { ...look("1", "box-tab"), command: { do: "resize", size: { width: 1e9, height: 300 } } }],
])("refuses an order for %s, and the agent does not wait", (_what, order) => {
  browser.receive("box", "browserOrder", order);
  expect(parts.perform).not.toHaveBeenCalled();
  expect(parts.tell).toHaveBeenCalledWith("box", "browserDone", "1", { problem: expect.any(String) });
});

it("does not let a server end or repeat an order of another one, or free the page of another one", () => {
  browser.receive("box", "browserOrder", look("1", "box-tab"));
  browser.receive("far", "browserCancel", { id: "1" });
  browser.receive("far", "browserOrder", look("1", "far-tab"));
  browser.receive("far", "browserRelease", { tabId: "box-tab" });
  expect(parts.cancel).not.toHaveBeenCalled();
  expect(parts.release).not.toHaveBeenCalled();
  expect(parts.perform).toHaveBeenCalledTimes(1);
  browser.receive("box", "browserCancel", { id: "1" });
  browser.receive("box", "browserRelease", { tabId: "box-tab" });
  expect(parts.cancel).toHaveBeenCalledWith("1");
  expect(parts.release).toHaveBeenCalledWith("box-tab");
});

it("joins what the agents do, and knows whose question it is", () => {
  const request = { id: "r", projectId: "box-p", site: "shop.example", agent: "Claude" };
  const strange = { ...request, id: "s", projectId: "own-p" };
  browser.receive("box", "browserAgents", { driven: ["box-tab", "own-tab"], requests: [request, strange, 7] });
  const own = { driven: ["own-tab"], requests: [] };
  expect(browser.all(own)).toEqual({ driven: ["own-tab", "box-tab"], requests: [request] });
  expect(browser.whoAsks("r")).toBe("box");
  expect(browser.whoAsks("s")).toBeUndefined();
});

it("ends everything of a server whose connection is gone", () => {
  browser.receive("box", "browserOrder", look("1", "box-tab"));
  browser.receive("far", "browserOrder", look("2", "far-tab"));
  browser.receive("box", "browserAgents", { driven: ["box-tab"], requests: [] });
  browser.lost("box");
  expect(parts.cancel.mock.calls).toEqual([["1"]]);
  expect(browser.all(nobody)).toEqual(nobody);
  expect(parts.changed).toHaveBeenCalledTimes(2);
});

it("opens only pages of the web for a tab of a server", () => {
  const tab = { id: "b", projectId: "p", kind: "browser", title: "Shop" };
  const urls = ["http://localhost:3000/", "file:///C:/secret.txt", "javascript:alert(1)", ""];
  const told = readTold({ projects: [], activeTabs: {}, tabs: urls.map((url) => ({ ...tab, url })) });
  expect(told?.tabs.map((one) => "url" in one && one.url)).toEqual(["http://localhost:3000/", "", "", ""]);
});
