import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => {
  const fake = vi.fn(async (..._call: unknown[]) => ({ ok: true }));
  vi.stubGlobal("window", {
    ade: { invoke: fake, on: () => undefined },
    matchMedia: () => ({ matches: true }),
    ...{ setTimeout: () => 1, clearTimeout: () => undefined },
  });
  return fake;
});

import { openWeb } from "../../src/renderer/browser/links";
import { freeOf } from "../../src/renderer/browser/place";
import { describeTool } from "../../src/renderer/chat/tools";
import { useView } from "../../src/renderer/state";
import { serverNames } from "../../src/renderer/terminal/servers";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AppState } from "../../src/shared/types";

describe("a link", () => {
  const tab = { id: "b", projectId: "p", kind: "browser", title: "", url: "http://localhost:3000/old" };
  const show = (localLinks = true, tabs: object[] = [], env = "windows") => {
    const projects = [{ id: "p", env }];
    const app = { settings: { ...DEFAULT_SETTINGS, localLinks }, projects, tabs, activeProjectId: "p" };
    useView.setState({ app: app as unknown as AppState });
  };
  beforeEach(() => invoke.mockClear());

  it("to the user's own computer opens in the project, any other in the usual browser", () => {
    show();
    openWeb("http://localhost:3000/a", "p");
    openWeb("http://0.0.0.0:3000");
    openWeb("https://example.com/", "p");
    expect(invoke.mock.calls).toEqual([
      ["openBrowser", "p", "http://localhost:3000/a"],
      ["openBrowser", "p", "http://localhost:3000/"],
      ["openLink", "https://example.com/"],
    ]);
  });

  it("goes to the tab that has this server already", async () => {
    show(true, [{ ...tab, id: "x", projectId: "q" }, { ...tab, id: "y", url: "" }, tab]);
    openWeb("http://localhost:3000/a", "p");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke.mock.calls).toEqual([
      ["setActiveTab", "p", "b"],
      ["browserNavigate", "b", "http://localhost:3000/a"],
    ]);
  });

  it("lets the project come back before a page opens in it, but not for the usual browser", async () => {
    show();
    const steps: string[] = [];
    const around = async (opening: () => Promise<unknown>) => {
      steps.push(`before ${invoke.mock.calls.length}`);
      await opening();
      steps.push(`after ${invoke.mock.calls.length}`);
    };
    openWeb("https://example.com/", "p", around);
    expect(steps).toEqual([]);
    invoke.mockClear();
    openWeb("http://localhost:3000/a", "p", around);
    await vi.waitFor(() => expect(steps).toEqual(["before 0", "after 1"]));
  });

  it("to a page of a server opens in the project, whatever the user wants for those of this computer", () => {
    show(false, [], "ssh:m");
    openWeb("http://localhost:3000/a", "p");
    openWeb("https://example.com/", "p");
    expect(invoke.mock.calls).toEqual([
      ["openBrowser", "p", "http://localhost:3000/a"],
      ["openLink", "https://example.com/"],
    ]);
  });

  it("goes to the usual browser if the user wants it so", () => {
    show(false, [tab]);
    openWeb("http://localhost:3000/a", "p");
    // No browser can open the address of all networks.
    openWeb("http://0.0.0.0:3000/b", "p");
    openWeb("https://example.com/", "p");
    expect(invoke.mock.calls).toEqual([
      ["openLink", "http://localhost:3000/a"],
      ["openLink", "http://localhost:3000/b"],
      ["openLink", "https://example.com/"],
    ]);
  });
});

describe("serverNames", () => {
  it("finds the addresses that programs print without a scheme", () => {
    const text = "Ready on localhost:3000, also 0.0.0.0:80/a?b=1. ([::1]:5173)";
    expect(serverNames(text).map(({ url }) => url)).toEqual([
      "http://localhost:3000",
      "http://0.0.0.0:80/a?b=1",
      "http://[::1]:5173",
    ]);
    const [{ start, end }] = serverNames(text);
    expect(text.slice(start, end)).toBe("localhost:3000");
  });

  it.each(["Listening on localhost:3000.", "localhost:3000...", "(localhost:3000)", "localhost:3000, ok"])(
    "ends before the sign of the sentence: %s",
    (text) => {
      expect(serverNames(text).map(({ url }) => url)).toEqual(["http://localhost:3000"]);
    },
  );

  it.each([
    "http://localhost:3000/",
    "my.localhost:3000",
    "/localhost:3000",
    "localhost:3000.log",
    "localhost",
    "10.127.0.0.1:80",
  ])("leaves %s alone", (text) => {
    expect(serverNames(text)).toEqual([]);
  });
});

it("leaves the messages of the app the room they need above or below a page", () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const place = box(100, 50, 900, 850);
  expect(freeOf(place, [])).toEqual(place);
  expect(freeOf(place, [box(700, 40, 1000, 90), box(700, 95, 1000, 140)])).toEqual(box(100, 140, 900, 850));
  expect(freeOf(place, [box(400, 800, 600, 840)])).toEqual(box(100, 50, 900, 800));
  // Beside the page, or below it.
  expect(freeOf(place, [box(900, 40, 1000, 90), box(0, 850, 900, 900)])).toEqual(place);
});

it("names the actions in the browser", () => {
  expect(describeTool("mcp__ade-browser__open", { url: "localhost:1" }, "")).toEqual({
    ...{ title: "Browser: open page", detail: "localhost:1" },
  });
  expect(describeTool("mcp__other__open", {}, "").title).toBe("other: open");
});
