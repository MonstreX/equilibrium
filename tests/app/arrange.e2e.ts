import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { splitPath } from "../../src/renderer/paths";
import { by, CMD, startStage, until } from "./harness";

const stage = await startStage("arrange", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project, linuxProject, folder } = stage;
const deep = join(folder, "a folder with a long name", "and another one", "the common folder");
mkdirSync(deep, { recursive: true });
const third = await stage.call("addProject", { env: host.env, path: deep });
for (let count = 0; count < 3; count++) await stage.call("openTerminal", project.id, { shell: CMD });

/** The name of the shell, which its tabs have. */
const NAME = by("cmd", "bash");
const projects = async () => (await stage.call("getState")).projects.map(({ id }) => id);
const tabs = async () => (await stage.call("getState")).tabs.map(({ title }) => title);
const shownTabs = (list: string) => stage.page.locator(`${list} .tab-label__title`).allInnerTexts();
const cardOf = (id: string) => stage.page.locator(`.project[data-sort-id="${id}"]`);

interface Point {
  x: number;
  y: number;
}
async function centre(selector: string): Promise<Point> {
  const box = await stage.page.locator(selector).first().boundingBox();
  assert(box, selector);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
/** Presses at the first point, goes to the second and stays there. */
async function drag(from: Point, to: Point): Promise<void> {
  await stage.page.mouse.move(from.x, from.y);
  await stage.page.mouse.down();
  await stage.page.mouse.move(to.x, to.y, { steps: 8 });
}
const nothingMoves = () =>
  until("the end of the movement", async () => (await stage.page.locator("[data-sorting], [data-sort]").count()) === 0);
const header = (id: string) => centre(`.project[data-sort-id="${id}"] .project__name`);

it("puts a project first when it is dropped above the list, and last when below", async () => {
  const { page } = stage;
  assert.deepEqual(await projects(), [project.id, linuxProject.id, third.id]);
  await drag(await header(linuxProject.id), { x: 90, y: 2 });
  assert.equal(await cardOf(linuxProject.id).getAttribute("data-sort"), "dragged");
  // The others have already made room, and the element is where it will stay.
  await until("room for the project", () =>
    cardOf(project.id).evaluate((card) => new DOMMatrix(getComputedStyle(card).transform).m42 > 20),
  );
  await stage.shot("drag-project");
  await page.mouse.up();
  await until("first", async () => (await projects())[0] === linuxProject.id);
  await nothingMoves();

  const active = (await stage.call("getState")).activeProjectId;
  await drag(await header(linuxProject.id), { x: 90, y: 5000 });
  await page.mouse.up();
  await until("last", async () => (await projects())[2] === linuxProject.id);
  await nothingMoves();
  assert.deepEqual(await projects(), [project.id, third.id, linuxProject.id]);
  assert.equal((await stage.call("getState")).activeProjectId, active, "a drag is not a click");
});

it("moves a project also by its picture", async () => {
  const before = await projects();
  await drag(await centre(`.project[data-sort-id="${project.id}"] img.project-icon`), { x: 90, y: 5000 });
  await stage.page.mouse.up();
  await until("last", async () => (await projects())[2] === project.id);
  await nothingMoves();
  await stage.call("placeProjects", null, before);
  await until(
    "back",
    async () => (await stage.page.locator(".project").first().getAttribute("data-sort-id")) === before[0],
  );
});

it("puts everything back on Esc", async () => {
  const before = await projects();
  await drag(await header(project.id), { x: 90, y: 5000 });
  await stage.page.keyboard.press("Escape");
  await nothingMoves();
  await stage.page.mouse.up();
  assert.deepEqual(await projects(), before);
  await stage.page.locator(".project__name", { hasText: third.name }).click();
  await until("a click works again", async () => (await stage.call("getState")).activeProjectId === third.id);
});

it("reorders the tabs in the bar, and shows them only there", async () => {
  const { page } = stage;
  await page.locator(".project__name", { hasText: project.name }).first().click();
  await until("the tabs", async () => (await shownTabs(".tab-bar")).length === 3);
  await drag(await centre(".tab-bar__tab:nth-child(1) .tab-label__title"), { x: 5000, y: 300 });
  await stage.shot("drag-tab");
  await page.mouse.up();
  await until("the first tab is the last", async () => (await tabs()).join() === `${NAME} 2,${NAME} 3,${NAME}`);
  await nothingMoves();
  assert.deepEqual(await shownTabs(".tab-bar"), [`${NAME} 2`, `${NAME} 3`, NAME]);

  await drag(await centre(".tab-bar__tab:nth-child(3) .tab-label__title"), { x: 1, y: 300 });
  await page.mouse.up();
  await until("it is the first again", async () => (await tabs()).join() === `${NAME},${NAME} 2,${NAME} 3`);
  await nothingMoves();
  assert.deepEqual(await shownTabs(".tab-bar"), [NAME, `${NAME} 2`, `${NAME} 3`]);
  assert.deepEqual(await shownTabs(".sidebar"), []);
  assert.equal((await projects())[0], project.id, "the project itself has not moved");
});

it("renames a tab with a double click, F2 and the menu", async () => {
  const { page } = stage;
  const label = (title: string) => page.locator(".tab-bar .tab-label", { hasText: new RegExp(`${title}$`) });
  const field = page.locator(".tab-bar .tab-label__field");
  const named = (title: string) => until(title, async () => (await tabs()).includes(title));

  // This tab has never been shown, and its terminal must not take the keys from the name.
  await label(`${NAME} 3`).dblclick();
  await field.waitFor();
  await page.waitForTimeout(500);
  await page.keyboard.type("сервер");
  await page.keyboard.press("Enter");
  await named("сервер");
  await until("the terminal has the keys again", () =>
    // Bash marks its prompts, so it has the field for commands.
    page.evaluate(
      (name) => document.activeElement?.classList.contains(name) ?? false,
      by("xterm-helper-textarea", "command-field__text"),
    ),
  );

  await label(`${NAME} 2`).focus();
  await page.keyboard.press("F2");
  await page.keyboard.type("тесты");
  await page.keyboard.press("Enter");
  await named("тесты");

  await label("тесты").click({ button: "right" });
  await stage.shot("tab-menu");
  await page.locator(".menu__item", { hasText: "Rename" }).click();
  await page.keyboard.type("не это");
  await page.keyboard.press("Escape");
  await field.waitFor({ state: "detached" });
  assert.deepEqual(await tabs(), [NAME, "тесты", "сервер"]);

  await label("тесты").click({ button: "right" });
  await page.locator(".menu__item", { hasText: "Close" }).click();
  await page.getByRole("dialog").locator(".button--main").click();
  await until("closed", async () => (await tabs()).join() === `${NAME},сервер`);
});

it("shows the icon beside the name and the path, and both ends of a long path", async () => {
  const { page } = stage;
  const box = async (part: string) => {
    const found = await cardOf(third.id).locator(part).boundingBox();
    assert(found, part);
    return found;
  };
  const [icon, name, path] = [await box(".project-icon"), await box(".project__name"), await box(".project__path")];
  assert(icon.x + icon.width < name.x && Math.abs(name.x - path.x) < 1);
  assert(name.y + name.height <= path.y + 1);
  assert(Math.abs(icon.y + icon.height / 2 - (name.y + path.y + path.height) / 2) < 2, "the icon is in the middle");
  // The width of the text itself: rounded numbers hide a missing fraction of a pixel, which is enough for the dots.
  const cut = (part: string) =>
    cardOf(third.id)
      .locator(part)
      .evaluate((span) => {
        const text = document.createRange();
        text.selectNodeContents(span);
        return text.getBoundingClientRect().width > span.getBoundingClientRect().width + 0.01;
      });
  assert.equal(await cut(".project__path-start"), true);
  assert.equal(await cut(".project__path-end"), false);
  assert.equal(await cardOf(third.id).locator(".project__path-end").innerText(), `${sep}the common folder`);
  await stage.call("updateSettings", { leftWidth: 180 });
  await until("the narrow list", async () => (await page.locator(".sidebar").boundingBox())?.width === 180);
  const lost = await cardOf(third.id)
    .locator(".project__path-end")
    .evaluate((span) => {
      const text = document.createRange();
      text.selectNodeContents(span);
      const [all, seen] = [text.getBoundingClientRect(), span.getBoundingClientRect()];
      return { start: seen.left - all.left, end: all.right - seen.right };
    });
  expect(lost.start).toBeGreaterThan(1);
  expect(lost.end).toBeLessThan(0.01);
  await stage.shot("cards-narrow");
  // Folders in the root of a drive: whatever is missing, there are dots in its place.
  let cuts = 0;
  const roots = [
    "E:\\telegram-bot",
    "E:\\my-long-project-name",
    "/srv/little-illicit-list",
    "/srv/common-mammoth-name",
  ];
  for (const path of roots) {
    const parts = await cardOf(third.id)
      .locator(".project__path")
      .evaluate((element, texts) => {
        const spans = [...element.children];
        const before = spans.map((span) => span.textContent);
        const show = (values: (string | null)[]) => {
          for (const [index, span] of spans.entries()) if (span.firstChild) span.firstChild.nodeValue = values[index];
        };
        show(texts);
        const missing = spans.map((span) => {
          const text = document.createRange();
          text.selectNodeContents(span);
          return text.getBoundingClientRect().width - span.getBoundingClientRect().width > 0.01;
        });
        show(before);
        return missing;
      }, splitPath(path));
    if (parts.includes(true)) cuts++;
    assert.equal(parts[0], parts.includes(true), `${path} has no dots`);
  }
  assert(cuts >= 2, "the longer ones do not fit");
  assert(await page.locator(".sidebar__list").evaluate((list) => list.scrollWidth <= list.clientWidth));
  await stage.call("updateSettings", { leftWidth: 268, usageInProjects: true });
  await until("the usual width", async () => (await page.locator(".sidebar").boundingBox())?.width === 268);
  await until("the limits", async () => (await page.locator(".project .usage__fill").count()) >= 2);
  const widths = await cardOf(project.id)
    .locator(".usage__track")
    .evaluateAll((tracks) =>
      tracks.map((track) => Math.round((100 * (track.firstElementChild?.clientWidth ?? 0)) / track.clientWidth)),
    );
  expect(widths[0]).toBeGreaterThan(4);
  expect(widths[0]).toBeLessThan(10);
  expect(widths[1]).toBeGreaterThan(82);
  await stage.shot("cards");
  await stage.call("updateSettings", { theme: "sand" });
  await until("the light theme", () => page.evaluate(() => document.documentElement.style.colorScheme === "light"));
  await stage.shot("cards-light");
});

it("keeps the order and the names after a restart", async () => {
  const before = [await projects(), await tabs()];
  await stage.app.close();
  await stage.start();
  assert.deepEqual([await projects(), await tabs()], before);
  assert.deepEqual(stage.problems, []);
});
