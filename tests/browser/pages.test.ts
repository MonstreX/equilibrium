import { beforeEach, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => [] as string[]);
const closed = vi.hoisted(() => vi.fn());
const proxies = vi.hoisted(() => [] as string[]);
const tryAgain = vi.hoisted(() => vi.fn());

vi.mock("electron", () => {
  const own = {
    ...{ getUserAgent: () => "", setUserAgent: () => undefined, on: () => undefined },
    ...{ setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined },
    webRequest: new Proxy({}, { get: () => () => undefined }),
    closeAllConnections: async () => undefined,
    setProxy: async ({ proxyRules, proxyBypassRules }: Record<string, string>) => {
      proxies.push(`${proxyRules} ${proxyBypassRules}`);
    },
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
    tryAgain = tryAgain;
  },
}));

import type { PageEvents } from "../../src/main/pages/page";
import { Pages, type Through } from "../../src/main/pages/pages";
import type { AppState } from "../../src/shared/types";

const stateWith = (inactive: boolean) =>
  ({
    projects: [{ id: "p", inactive }],
    tabs: [{ id: "b", projectId: "p", kind: "browser", title: "Shop", url: "http://localhost:3000/" }],
  }) as unknown as AppState;
const place = { x: 0, y: 0, width: 100, height: 100 };

beforeEach(() => {
  loaded.length = 0;
  proxies.length = 0;
  closed.mockClear();
  tryAgain.mockClear();
});

it("sends the pages of a server through its connection, and nowhere without one", async () => {
  let through: Through = { port: 4000 };
  const pages = new Pages(
    () => undefined,
    () => ({}) as PageEvents,
    () => through,
  );
  const follow = async (now: Through) => {
    through = now;
    pages.follow(stateWith(false));
    await new Promise((done) => setTimeout(done));
  };
  await follow({ port: 4000 });
  pages.layout("b", place);
  await follow({ port: 4000 });
  expect(proxies).toEqual(["socks5://127.0.0.1:4000 <-loopback>"]);

  await follow({});
  expect(proxies.at(-1)).toBe("socks5://127.0.0.1:1 <-loopback>");
  expect(tryAgain).not.toHaveBeenCalled();
  await follow({ port: 5000 });
  expect(proxies.at(-1)).toBe("socks5://127.0.0.1:5000 <-loopback>");
  expect(tryAgain).toHaveBeenCalledTimes(1);
});

it("leaves the pages of this computer alone", () => {
  const pages = new Pages(
    () => undefined,
    () => ({}) as PageEvents,
  );
  pages.follow(stateWith(false));
  pages.layout("b", place);
  pages.follow(stateWith(false));
  expect(proxies).toEqual([]);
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
