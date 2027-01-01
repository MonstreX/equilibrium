import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { startStage, until } from "./harness";

/** The panel with the projects, narrow and open. */
const stage = await startStage("narrow");
const { page, folder } = stage;
const add = async (name: string, groupId?: string) => {
  mkdirSync(join(folder, name));
  return stage.call("addProject", { env: host.env, path: join(folder, name), ...(groupId ? { groupId } : {}) });
};
await stage.call("addGroup", { name: "Work", icon: "star", color: "#5b8def", projectIds: [] });
const [group] = (await stage.call("getState")).groups;
const shop = await add("shop", group.id);
const lab = await add("lab");
const LONG = "C++ and a rather long name of a group (old)";
await stage.call("addGroup", { name: LONG, icon: "star", color: "#c89b4b", projectIds: [] });
const old = (await stage.call("getState")).groups.find(({ name }) => name === LONG);
for (const groupId of [undefined, old?.id]) {
  const { id } = await add(groupId ? "aged" : "rest", groupId);
  await stage.call("setProjectInactive", id, true);
}

const panel = page.locator(".sidebar");
const over = page.locator(".sidebar__body--over");
const button = (name: string) => page.getByRole("button", { name, exact: true });
const widthOf = async (selector: string) => (await page.locator(selector).first().boundingBox())?.width ?? 0;
const away = () => page.mouse.move(700, 300);
const SIGNS = ".sidebar__fold, .group-icon, .project__icon, .inactive__head > .icon, .inactive .project-icon";
/** Where the icons of the panel stand. */
const icons = () =>
  panel.evaluate(
    (own, signs) =>
      [...own.querySelectorAll(signs)].map((one) => {
        const { left, top, height } = one.getBoundingClientRect();
        return { left: Math.round(left), top: Math.round(top), height: Math.round(height) };
      }),
    SIGNS,
  );
const heights = async () => (await icons()).map(({ top, height }) => [top, height]);
const icon = (id: string) => page.locator(`.project[data-sort-id="${id}"] .project__icon`);
const closed = () => over.waitFor({ state: "detached" });
const narrow = async () => (await stage.call("getState")).settings.leftNarrow;

it("shows only icons after a click, and the middle gets the room", async () => {
  const [wide, main, before] = [await widthOf(".sidebar"), await widthOf(".workspace__main"), await heights()];
  await button("Show only icons").click();
  await until("the narrow panel", async () => (await widthOf(".sidebar")) < 75);
  // The pointer is still on the button, and the panel does not open under it again.
  await page.waitForTimeout(500);
  expect(await over.count()).toBe(0);
  expect(await narrow()).toBe(true);
  expect(Math.round((await widthOf(".workspace__main")) - main)).toBe(Math.round(wide - (await widthOf(".sidebar"))));
  expect(await heights()).toEqual(before);
  // Nothing sticks out of it, and the names are still there for those who do not see them.
  const edges = await panel.evaluate((own) => [own.scrollWidth, own.clientWidth]);
  expect(edges[0]).toBe(edges[1]);
  await page.locator(".project__select", { hasText: "lab" }).waitFor();
  await page.locator(".inactive__head").click();
  await page.locator(".inactive__project").first().waitFor();
  await away();
  await over.waitFor({ state: "detached" });
  await stage.shot("sidebar-narrow");
});

it("opens over the middle while the pointer is on it, and everything stays where it was", async () => {
  const [main, before] = [await widthOf(".workspace__main"), await icons()];
  await panel.evaluate((own) => {
    own.addEventListener("transitionend", (event) => {
      const { target, propertyName } = event as TransitionEvent;
      if ((target as HTMLElement).classList.contains("sidebar__body"))
        own.dataset.moved = `${own.dataset.moved ?? ""} ${propertyName}`;
    });
    // A quarter of a second is too short to be looked for from here.
    own.addEventListener("transitionrun", (event) => {
      const { target, propertyName } = event as TransitionEvent;
      if ((target as HTMLElement).classList.contains("sidebar__body--closing")) own.dataset.closes = propertyName;
    });
  });
  const moved = () => panel.getAttribute("data-moved");
  await page.locator(`.project[data-sort-id="${lab.id}"] .project__icon`).hover();
  await over.waitFor();
  expect(await widthOf(".workspace__main")).toBe(main);
  expect(await icons()).toEqual(before);
  await expect.poll(moved).toBe(" clip-path");
  await stage.shot("sidebar-over");
  await page.locator(`.project[data-sort-id="${shop.id}"] .project__name`).click();
  await until("the project", async () => (await stage.call("getState")).activeProjectId === shop.id);
  await over.waitFor();
  expect(await panel.getAttribute("data-closes")).toBe(null);
  await away();
  await over.waitFor({ state: "detached" });
  expect(await panel.getAttribute("data-closes")).toBe("clip-path");
});

it("stays open for its menus, and for the keys", async () => {
  await page.locator(`.project[data-sort-id="${lab.id}"] .project__icon`).hover();
  await over.waitFor();
  await button("Actions for the project lab").click();
  await page.locator(".menu:popover-open").getByText("Make inactive").waitFor();
  await away();
  await page.waitForTimeout(700);
  expect(await over.count()).toBe(1);
  await page.keyboard.press("Escape");
  await page.mouse.click(700, 300);
  await over.waitFor({ state: "detached" });
  await page.locator(".toolbar__button--settings").focus();
  await page.keyboard.press("Tab");
  await over.waitFor();
  expect(await page.evaluate(() => document.activeElement?.closest(".sidebar") !== null)).toBe(true);
  await page.keyboard.press("Escape");
  await over.waitFor({ state: "detached" });
});

it("opens to the other side at the right edge, and can be kept open", async () => {
  await stage.call("updateSettings", { arrangement: "files-main-projects" });
  await away();
  const edge = async () => {
    const box = await page.locator(".sidebar__body").boundingBox();
    return box ? Math.round(box.x + box.width) : 0;
  };
  await until("the right side", async () => (await edge()) >= (await page.evaluate(() => innerWidth)) - 2);
  const before = await icons();
  await icon(lab.id).hover();
  await over.waitFor();
  expect(await icons()).toEqual(before);
  expect(await edge()).toBeGreaterThanOrEqual((await page.evaluate(() => innerWidth)) - 2);
  await stage.shot("sidebar-over-right");
  await icon(shop.id).click();
  await until("the other project", async () => (await stage.call("getState")).activeProjectId === shop.id);

  // Only the rows are mirrored, not the windows that open from them.
  await button("Actions for the project lab").click();
  await page.locator(".menu:popover-open").getByText("Project commands…").click();
  const commands = page.getByRole("dialog");
  await commands.waitFor();
  expect(await commands.evaluate((one) => getComputedStyle(one).direction)).toBe("ltr");
  await stage.shot("sidebar-right-window");
  await page.keyboard.press("Escape");
  await commands.waitFor({ state: "detached" });
  await icon(lab.id).hover();
  await over.waitFor();

  // The panel itself is taken by its header.
  const title = await page.locator(".sidebar__title").boundingBox();
  assert(title);
  const [x, y] = [title.x + title.width / 2, title.y + title.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y, { steps: 5 });
  await page.locator(".workspace[data-sorting]").waitFor();
  await page.waitForTimeout(700);
  expect(await over.count()).toBe(1);
  await page.mouse.move(x, y, { steps: 5 });
  await page.mouse.up();
  await page.locator(".workspace[data-sorting]").waitFor({ state: "detached" });
  await icon(lab.id).hover();
  await over.waitFor();
  await button("Keep the panel open").click();
  await until("the wide panel", async () => (await widthOf(".sidebar")) > 200);
  expect(await narrow()).toBe(false);
  expect(await over.count()).toBe(0);
});

it("is made narrow in the settings, and opens at the first visit of the pointer", async () => {
  await stage.call("updateSettings", { arrangement: "projects-main-files" });
  await button("Settings").click();
  await button("General").click();
  await page.getByLabel("Only icons in the projects panel", { exact: true }).check();
  await until("the narrow panel", narrow);
  await page.keyboard.press("Escape");
  await page.locator(".settings").waitFor({ state: "detached" });
  await icon(lab.id).hover();
  await over.waitFor();
  await away();
  await closed();
});

it("does not stay open for keys that were used in it before", async () => {
  await page.locator(".toolbar__button--settings").focus();
  await page.keyboard.press("Tab");
  await over.waitFor();
  await page.mouse.click(700, 300);
  await closed();
  const work = page.locator(".group__fold").first();
  await work.locator(".group-icon").hover();
  await over.waitFor();
  await work.click();
  await away();
  await closed();
  // The preview of the folded group is no reason to stay.
  await work.locator(".group-icon").hover();
  await page.locator(".preview--group:popover-open").waitFor();
  expect(await over.count()).toBe(1);
  await page.keyboard.press("Escape");
  await closed();
  await away();
  await work.click();
  await away();
  await closed();
});

it("stays open while the keys go through it, though the pointer has left", async () => {
  await icon(lab.id).hover();
  await over.waitFor();
  await page.locator(".sidebar__fold").focus();
  await page.keyboard.press("Tab");
  await away();
  await page.waitForTimeout(700);
  expect(await over.count()).toBe(1);
  expect(await button("Add project").evaluate((one) => one === document.activeElement)).toBe(true);
  await page.keyboard.press("Escape");
  await closed();
});

it("stays open for a question and while a project is dragged", async () => {
  await icon(lab.id).hover();
  await over.waitFor();
  await button("Actions for the project lab").click();
  await page.locator(".menu:popover-open").getByText("Remove from the list…").click();
  const question = page.getByRole("dialog");
  await question.waitFor();
  await away();
  await page.waitForTimeout(700);
  expect(await over.count()).toBe(1);
  await question.getByRole("button", { name: "Cancel" }).click();
  await closed();

  await icon(lab.id).hover();
  await over.waitFor();
  const box = await icon(lab.id).boundingBox();
  assert(box);
  await page.mouse.down();
  await page.mouse.move(box.x + 10, box.y - 20, { steps: 4 });
  await page.mouse.move(700, box.y - 20, { steps: 4 });
  await page.locator("[data-sorting]").waitFor();
  await page.waitForTimeout(700);
  expect(await over.count()).toBe(1);
  await page.mouse.up();
  await closed();
});

it("moves nothing with an empty list of inactive projects either", async () => {
  for (const { id } of (await stage.call("getState")).projects) await stage.call("setProjectInactive", id, false);
  const hint = page.locator(".inactive__empty");
  await hint.waitFor();
  await away();
  await closed();
  const before = await icons();
  await icon(lab.id).hover();
  await over.waitFor();
  expect(await icons()).toEqual(before);
  // The whole hint can be read.
  expect(await hint.evaluate((one) => one.scrollHeight <= one.clientHeight && one.scrollWidth <= one.clientWidth)).toBe(
    true,
  );
  await away();
  await closed();
});

it("is still narrow after a restart", async () => {
  await stage.app.close();
  await stage.start();
  await stage.page.locator(".sidebar__body--icons").waitFor();
  expect(stage.problems).toEqual([]);
});
