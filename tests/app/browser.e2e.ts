import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import type { Tab } from "../../src/shared/types";
import { Agent, refOf, serve, signedIn } from "./browsing";
import { by, SHELL, startStage, until } from "./harness";

const PAGE = `<!doctype html><title>Shop</title><body style="margin:0">
<h1>Goods</h1>
<form onsubmit="event.preventDefault(); say('sent ' + name.value)"><label>Name <input name="name"></label></form>
<button onclick="say('pressed ' + innerWidth)">Buy</button> <a href="/second">Second page</a>
<a href="/second" target="_blank">New tab</a>
<p id="out">nothing</p><div style="height:3000px"></div>
<script>function say(text) { out.textContent = text; } console.warn("careful"); fetch("/missing");</script>`;

const server = await serve((request, response) => {
  const [status, body] =
    request.url === "/missing" ? [404, ""] : [200, request.url === "/" ? PAGE : "<title>Second</title><p>Other text"];
  response.writeHead(status, { "content-type": "text/html" }).end(body);
});
const { port } = server;
const LOCAL = `http://localhost:${port}/`;
const SITE = `http://shop.test:${port}/`;

const stage = await startStage("browser", signedIn);
const { project } = stage;
const button = (name: string | RegExp) => stage.page.getByRole("button", { name, exact: true });
const address = () => stage.page.getByRole("textbox", { name: "Address" });
let chat: Tab;

const tabs = async () => (await stage.call("getState")).tabs;
const browserTab = async () => {
  const { tabs, activeTabs } = await stage.call("getState");
  const own = tabs.filter(({ kind, projectId }) => kind === "browser" && projectId === project.id);
  return own.find(({ id }) => id === activeTabs[project.id]) ?? own.at(-1);
};
/** Where the page is in the window; nothing if it is not there. */
const bounds = () =>
  stage.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find((candidate) => candidate.isVisible());
    return window?.contentView.children.at(-1)?.getBounds();
  });
const noPage = () => until("no page in the window", async () => (await bounds()) === undefined);

const agent = new Agent(stage, () => chat);
const start = agent.start.bind(agent);
const answer = agent.answer.bind(agent);
const use = agent.use.bind(agent);

beforeAll(async () => {
  chat = await stage.call("openChat", project.id, {});
});
afterAll(() => server.close());

it("opens a page for the agent without taking the user away from the chat", async () => {
  expect(await use("open", { url: `localhost:${port}` })).toContain("Title: Shop");
  const { activeTabs } = await stage.call("getState");
  assert.equal(activeTabs[project.id], chat.id);
  assert.equal(await bounds(), undefined);
  assert.equal((await browserTab())?.title, "Shop");
});

it("lets the agent read, type, click, scroll and run code on a page nobody looks at", async () => {
  const outline = await use("read");
  expect(outline).toContain('heading "Goods" level=1');
  await use("type", { ref: refOf(outline, "Name"), text: "Anna", submit: true });
  expect(await use("evaluate", { code: "out.textContent" })).toContain("sent Anna");
  await use("type", { ref: refOf(outline, "Name"), text: "Ivan", replace: true });
  await use("press", { key: "Enter" });
  expect(await use("evaluate", { code: "await Promise.resolve(out.textContent)" })).toContain("sent Ivan");
  await use("click", { ref: refOf(outline, "Buy") });
  expect(await use("evaluate", { code: "out.textContent" })).toContain("pressed 12");
  expect(await use("scroll", { down: 500 })).toContain("Scrolled to 500 of");
  // Animations go on as they do on a page the user sees.
  const frame = "await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done('drawn'))))";
  expect(await use("evaluate", { code: frame })).toContain("drawn");
  expect(await use("evaluate", { code: "missing.name" })).toContain("missing is not defined");
  expect(await use("click", { ref: 99999 })).toContain("There is no element 99999");
});

it("gives pictures, the console, requests and another size of the screen", async () => {
  expect(await use("screenshot")).toMatch(/\[image \d{4,}\]/);
  expect(await use("console")).toContain("[warning] careful");
  expect(await use("requests")).toContain(`404 GET ${LOCAL}missing`);
  await use("resize", { width: 390, height: 844 });
  expect(await use("evaluate", { code: "innerWidth + 'x' + innerHeight" })).toContain("390x844");
  const outline = await use("read");
  await use("click", { ref: refOf(outline, "Buy") });
  expect(await use("evaluate", { code: "out.textContent" })).toContain("pressed 390");
  await use("resize");
  expect(await use("evaluate", { code: "alert('stop'); confirm('sure?')" })).toMatch(/false[\s\S]*\(alert\): stop/);
});

it("gives a page no way to the app, the camera or the computer", async () => {
  expect(await use("evaluate", { code: "[typeof ade, typeof require, typeof process].join()" })).toContain(
    "undefined,undefined,undefined",
  );
  const camera = "await navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'seen', (e) => e.name)";
  expect(await use("evaluate", { code: camera })).toContain("NotAllowedError");
  const place =
    "await new Promise((d) => navigator.geolocation.getCurrentPosition(() => d('found'), (e) => d(e.code)))";
  expect(await use("evaluate", { code: place })).toMatch(/^```\n1\n/);
});

it("shows the page in its tab and gives way to menus", async () => {
  const { page } = stage;
  const tab = await browserTab();
  assert(tab);
  await stage.call("setActiveTab", project.id, tab.id);
  // The line about the agent goes away with the end of its answer, and the page follows.
  await agent.rests();
  await until("the page in its place", async () => {
    const [place, shown] = [await page.locator(".browser__page").boundingBox(), await bounds()];
    return place && shown && shown.x === Math.round(place.x) && shown.y === Math.round(place.y);
  });
  assert.equal(await address().inputValue(), LOCAL);
  await button("New tab").click();
  await noPage();
  await page.keyboard.press("Escape");
  await until("the page is back", bounds);
  // The narrow panel with the projects opens over the page, too.
  await stage.call("updateSettings", { leftNarrow: true });
  await page.locator(".sidebar__body--icons").waitFor();
  await page.locator(".sidebar .project__icon").first().hover();
  await noPage();
  await page.mouse.move(700, 60);
  await until("the page is back after the panel", bounds);
  await stage.call("updateSettings", { leftNarrow: false });
  await page.locator(".sidebar__body--icons").waitFor({ state: "detached" });
  await stage.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.isVisible())
      ?.minimize();
  });
  expect(await use("screenshot")).toMatch(/\[image \d{4,}\]/);
  // Without the focus: whoever types at this moment would press keys here.
  await stage.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.isMinimized())
      ?.showInactive();
  });
  await until("the page is back after minimizing", bounds);
  // A panel goes over the page; also one that is put back where it was.
  const header = await stage.page.locator(".sidebar__header").boundingBox();
  assert(header);
  await stage.page.mouse.move(header.x + 60, header.y + 6);
  await stage.page.mouse.down();
  await stage.page.mouse.move(header.x + 160, header.y + 6, { steps: 4 });
  await noPage();
  await stage.page.keyboard.press("Escape");
  await stage.page.mouse.up();
  await until("the page is back after the panel", bounds);
});

it("makes the page itself larger, and the agent still hits what it aims at", async () => {
  const press = (keyCode: string, times: number) =>
    stage.app.evaluate(
      ({ webContents }, [url, key, count]) => {
        const page = webContents.getAllWebContents().find((contents) => contents.getURL() === url);
        for (let step = 0; step < Number(count); step++) {
          page?.sendInputEvent({ type: "keyDown", keyCode: String(key), modifiers: ["control"] });
          page?.sendInputEvent({ type: "keyUp", keyCode: String(key), modifiers: ["control"] });
        }
      },
      [LOCAL, keyCode, times] as const,
    );
  const wide = async () => Number((await use("evaluate", { code: "innerWidth" })).match(/^\d+$/m)?.[0]);
  // A window that has just come back gets its size in several steps.
  const usual = await until("the size of the window", async () => {
    const [width, place] = [await wide(), await bounds()];
    return width === place?.width ? width : null;
  });
  await press("=", 5);
  await until("the page is larger", async () => Math.abs((await wide()) - usual / 1.5) < 2);
  assert.equal((await stage.call("getState")).settings.uiFontSize, 13);
  await use("evaluate", { code: "out.textContent = ''" });
  await use("click", { ref: refOf(await use("read"), "Buy") });
  expect(await use("evaluate", { code: "out.textContent" })).toContain("pressed");
  const middle =
    "out.textContent = ''; const { x, y, width, height } = document.querySelector('button').getBoundingClientRect(); " +
    "[x + width / 2, y + height / 2].join()";
  const [x, y] = ((await use("evaluate", { code: middle })).match(/^[\d.]+,[\d.]+$/m)?.[0] ?? "")
    .split(",")
    .map(Number);
  await use("click", { x, y });
  expect(await use("evaluate", { code: "out.textContent" })).toContain("pressed");
  await press("0", 1);
  await until("the usual size", async () => (await wide()) === usual);
});

it("asks about another site, for one answer or for ever", async () => {
  await start("open", { url: SITE });
  await stage.page.getByRole("list", { name: "Requests of agents" }).getByText("shop.test").waitFor();
  assert.equal(await stage.tabState(chat), "attention");
  await stage.shot("browser-site");
  await button("Deny").click();
  expect(await answer()).toContain("has not allowed");
  assert.equal(await address().inputValue(), LOCAL);

  await start("open", { url: SITE });
  await button("Allow until the end of the answer").click();
  expect(await answer()).toContain(`URL: ${SITE}`);
  // The next message is another answer.
  await start("read");
  await button("Always in this project").click();
  expect(await answer()).toContain("Goods");
  expect(await use("read")).toContain("Goods");
  const { projects } = await stage.call("getState");
  expect(projects.find(({ id }) => id === project.id)?.allowedSites).toEqual([`shop.test:${port}`]);
});

it("lists the allowed sites with the project, where they can be taken back", async () => {
  await button(`Actions for the project ${project.name}`).click();
  await button("Name and icon…").click();
  const dialog = stage.page.getByRole("dialog");
  await dialog.getByText(`shop.test:${port}`).waitFor();
  await noPage();
  await stage.shot("browser-allowed");
  await dialog.getByRole("button", { name: `Remove shop.test:${port}` }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await until("nothing is allowed", async () => {
    const { projects } = await stage.call("getState");
    return projects.find(({ id }) => id === project.id)?.allowedSites.length === 0;
  });
  await start("read");
  await button("Deny").click();
  expect(await answer()).toContain("has not allowed");
});

it("shows who drives and gives the control back to the user", async () => {
  await use("open", { url: LOCAL });
  await start("evaluate", { code: "await new Promise((done) => setTimeout(done, 9000))" });
  await stage.page.getByText("An agent is using the browser").waitFor();
  await stage.shot("browser-driven");
  await button("Take control").click();
  expect(await answer()).toContain("The user has taken control");
  await until("nobody drives", async () => (await stage.call("browserAgents")).driven.length === 0);
  assert.equal(await stage.page.getByText("An agent is using the browser").count(), 0);
  expect(await use("evaluate", { code: "1 + 1" })).toContain("2");
});

it("goes where the user says", async () => {
  await address().fill(`localhost:${port}/second`);
  await address().press("Enter");
  await until("the second page", async () => (await browserTab())?.title === "Second");
  await button("Back").click();
  await until("the page before", async () => (await browserTab())?.title === "Shop");
  await address().fill("file:///C:/Windows/win.ini");
  await address().press("Enter");
  await stage.page.getByRole("alert").getByText("This is not the address of a web page").waitFor();
  await button("Close message").click();
  await address().fill("localhost:1");
  await address().press("Enter");
  await stage.page.getByText("The page has not opened").waitFor();
  await noPage();
  await stage.shot("browser-failed");
});

it("opens links to a new tab in a tab of the project", async () => {
  await use("open", { url: LOCAL });
  const before = (await tabs()).length;
  await use("click", { ref: refOf(await use("read"), "New tab") });
  await until("one more tab", async () => (await tabs()).length === before + 1);
  await until("its name", async () => (await browserTab())?.title === "Second");
});

it("keeps the data of projects apart and deletes them with the project", async () => {
  await use("open", { url: LOCAL });
  await use("evaluate", { code: "localStorage.setItem('mine', 'yes')" });
  const folder = join(stage.home, "other");
  mkdirSync(folder);
  const other = await stage.call("addProject", { env: host.env, path: folder });
  const own = await stage.call("openBrowser", other.id, LOCAL);
  await until("the page of the other project", async () => {
    const state = await stage.call("browserState", own.id);
    return state?.title === "Shop" && !state.loading;
  });
  const saved = () =>
    stage.app.evaluate(
      ({ webContents }, url) =>
        Promise.all(
          webContents
            .getAllWebContents()
            .filter((contents) => contents.getURL() === url)
            .map((contents) => contents.executeJavaScript("localStorage.getItem('mine')")),
        ),
      LOCAL,
    );
  // The first project may have two such tabs, and they share their data.
  expect(new Set(await saved())).toEqual(new Set([null, "yes"]));
  const cookies = () =>
    stage.app.evaluate(
      ({ session }, id) => session.fromPartition(`persist:project-${id}`).cookies.get({ name: "kept" }),
      other.id,
    );
  await stage.app.evaluate(
    ({ session }, [id, url]) =>
      session
        .fromPartition(`persist:project-${id}`)
        .cookies.set({ url, name: "kept", value: "1", expirationDate: Date.now() / 1000 + 9999 }),
    [other.id, LOCAL],
  );
  assert.equal((await cookies()).length, 1);
  await stage.call("removeProject", other.id);
  await until("the data are gone", async () => (await cookies()).length === 0);
  await stage.call("setActiveProject", project.id);
});

it("opens the address of a server from the output of a terminal with one click", async () => {
  const before = (await tabs()).length;
  const shell = await stage.openShell(project, SHELL);
  await stage.showTab(shell);
  // Several lines, as servers print them: xterm looks for links anew only when the pointer comes to another line.
  await stage.type(
    by(
      `cls; "starting", "", ("ready on " + "localhost:${port}"), "", "press Ctrl+C"`,
      `clear; printf '%s\\n' starting '' 'ready on ''localhost:${port}' '' 'press Ctrl+C'`,
    ),
  );
  await until("the address", async () => (await stage.output(shell)).includes(`ready on localhost:${port}`));
  // The line is among the first ones; the pointer shows where the link is. The screen moves down to the field.
  const place = () => stage.page.locator(".terminal-view--current:not([hidden]) .xterm-screen").boundingBox();
  const found = async () => {
    const screen = await place();
    if (!screen) return null;
    for (let y = screen.y + 6; y < screen.y + 200; y += 9) {
      await stage.page.mouse.move(screen.x + 95, y);
      await stage.page.mouse.move(screen.x + 98, y);
      await stage.page.waitForTimeout(60);
      if ((await stage.page.locator(".xterm-cursor-pointer").count()) > 0) return { x: screen.x + 98, y };
    }
    return null;
  };
  const { x, y } = await until("the link", found);
  await stage.page.mouse.click(x, y);
  await until("the page of the server", async () => {
    const { tabs, activeTabs } = await stage.call("getState");
    const active = tabs.find(({ id }) => id === activeTabs[project.id]);
    return active?.kind === "browser" && active.url === LOCAL;
  });
  // It has been open already, so there is only the shell more.
  assert.equal((await tabs()).length, before + 1);
});

it("keeps the address over a restart", async () => {
  await address().fill(`localhost:${port}/second`);
  await address().press("Enter");
  await until("the second page", async () => (await browserTab())?.title === "Second");
  await stage.page.waitForTimeout(800);
  await stage.app.close();
  await stage.start();
  await until("the page", bounds);
  assert.equal(await address().inputValue(), `${LOCAL}second`);
  // The page is there before it has told its title.
  await until("its title", async () => (await browserTab())?.title === "Second");
});

it("reports no defects of the page", () => {
  assert.deepEqual(stage.problems, []);
});
