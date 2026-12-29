import { beforeEach, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => [] as string[]);
const closed = vi.hoisted(() => vi.fn());

vi.mock("electron", () => {
  const own = {
    ...{ getUserAgent: () => "", setUserAgent: () => undefined, on: () => undefined },
    ...{ setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined },
    webRequest: new Proxy({}, { get: () => () => undefined }),
  };
  class BrowserWindow {
    contentView = { addChildView: () => undefined };
    destroy = () => undefined;
  }
  return { BrowserWindow, session: { fromPartition: () => own } };
});
vi.mock("../../src/main/pages/page", () => ({
  Page: class {
    contents = { isDestroyed: () => false, isFocused: () => false };
    view = { getBounds: () => ({ width: 1, height: 1 }), setBounds: () => undefined };
    navigate = (url: string) => loaded.push(url);
    close = closed;
  },
}));

import type { PageEvents } from "../../src/main/pages/page";
import { Pages } from "../../src/main/pages/pages";
import type { AppState } from "../../src/shared/types";

const stateWith = (inactive: boolean) =>
  ({
    projects: [{ id: "p", inactive }],
    tabs: [{ id: "b", projectId: "p", kind: "browser", title: "Shop", url: "http://localhost:3000/" }],
  }) as unknown as AppState;
const place = { x: 0, y: 0, width: 100, height: 100 };

beforeEach(() => {
  loaded.length = 0;
  closed.mockClear();
});

it("has no page for a tab of an inactive project, whoever asks for it, until the project is back", () => {
  const pages = new Pages(
    () => undefined,
    () => ({}) as PageEvents,
  );
  pages.follow(stateWith(false));
  pages.layout("b", place);
  expect(loaded).toHaveLength(1);

  pages.follow(stateWith(true));
  expect(closed).toHaveBeenCalledTimes(1);
  // `browserLayout` asks for the tab first; an order of an agent does not.
  expect(pages.tab("b")).toBeUndefined();
  expect(() => pages.page("b")).toThrow("closed");
  expect(loaded).toHaveLength(1);

  pages.follow(stateWith(false));
  pages.layout("b", place);
  expect(loaded).toHaveLength(2);
});
