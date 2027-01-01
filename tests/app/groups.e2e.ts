import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { startStage, until } from "./harness";

const stage = await startStage("groups", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project, linuxProject, folder } = stage;
const addFolder = async (name: string) => {
  mkdirSync(join(folder, name));
  return stage.call("addProject", { env: host.env, path: join(folder, name) });
};
const shop = await addFolder("shop");
const lab = await addFolder("lab");

const names = new Map(
  [project, linuxProject, shop, lab].map(({ id }, index) => [id, ["main", "wsl", "shop", "lab"][index]]),
);
/** The rows of the sidebar as the user sees them: `[Name]` is a group, `-` the part without one. */
const rows = async () => {
  const seen = await page.locator(".sidebar__list [data-head-id], .sidebar__list .project").evaluateAll((all) =>
    all.map((row) => {
      const { headId, sortId } = (row as HTMLElement).dataset;
      return headId === undefined ? sortId : (row.querySelector(".group__name")?.textContent ?? "-");
    }),
  );
  return seen.map((row) => names.get(row ?? "") ?? (row === "-" ? row : `[${row}]`)).join(" ");
};
const see = (wanted: string) => expect.poll(rows, { timeout: 5000 }).toBe(wanted);
/** The same in the state that is saved. */
const saved = async () => {
  const { groups, projects } = await stage.call("getState");
  return projects.map(({ id, groupId }) => {
    const group = groups.find((one) => one.id === groupId);
    return `${group ? `${group.name}/` : ""}${names.get(id)}`;
  });
};

const button = (name: string) => page.getByRole("button", { name, exact: true });
const item = (name: string) => page.locator(".menu:popover-open").getByRole("button", { name, exact: true });
/** The groups stand in a menu beside the one of the project. */
async function moveBy(id: string, name: string): Promise<void> {
  await card(id).locator(".project__select").click({ button: "right" });
  await item("Move to group").hover();
  await item(name).click();
}
const group = (name: string) => page.locator(".group", { has: page.locator(".group__name", { hasText: name }) });
const card = (id: string) => page.locator(`.project[data-sort-id="${id}"]`);

async function middle(selector: string): Promise<{ x: number; y: number; height: number }> {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`Not seen: ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, height: box.height };
}
const nameOf = (id: string) => `.project[data-sort-id="${id}"] .project__name`;
/** Takes the project at its name and holds it so that its name is `by` pixels under the middle of the other element. */
async function hold(id: string, over: string, by: number): Promise<void> {
  const from = await middle(nameOf(id));
  const to = await middle(over);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, to.y + by, { steps: 10 });
}
async function drop(): Promise<void> {
  await page.mouse.up();
  await until("the end", async () => (await page.locator("[data-sorting], [data-sort], [data-aim]").count()) === 0);
}

it("makes a group with a name, a picture and projects", async () => {
  await button("Add project").click();
  await item("New group…").click();
  const dialog = page.getByRole("dialog", { name: "New group" });
  expect(await dialog.getByRole("button", { name: "Create" }).isDisabled()).toBe(true);
  // The name has the focus.
  await page.keyboard.type("Shop");
  await dialog.getByRole("radio", { name: "Shopping cart" }).check();
  await dialog.getByRole("checkbox", { name: "shop" }).check();
  await stage.shot("group-dialog");
  await dialog.getByRole("button", { name: "Create" }).click();
  await see("[Shop] shop - main wsl lab");
  expect((await stage.call("getState")).groups).toMatchObject([{ name: "Shop", icon: "cart", folded: false }]);

  // And from the menu of a project.
  await moveBy(lab.id, "New group…");
  await page.keyboard.type("Trials");
  await page.keyboard.press("Enter");
  await see("[Shop] shop [Trials] lab - main wsl");
  await stage.shot("groups");
});

it("moves a project by the menu", async () => {
  await moveBy(linuxProject.id, "Shop");
  await see("[Shop] shop wsl [Trials] lab - main");
  await moveBy(linuxProject.id, "Without a group");
  await see("[Shop] shop [Trials] lab - main wsl");
});

it("moves a project by dragging: into a group, within it, and out of it", async () => {
  await hold(project.id, nameOf(shop.id), -4);
  expect(await group("Shop").locator("[data-aim]").count()).toBe(1);
  await stage.shot("group-drag");
  await drop();
  await see("[Shop] main shop [Trials] lab - wsl");
  await until("saved", async () => (await saved()).join() === "Shop/main,Shop/shop,Trials/lab,wsl");

  await hold(project.id, nameOf(shop.id), 4);
  await drop();
  await see("[Shop] shop main [Trials] lab - wsl");

  await hold(project.id, nameOf(linuxProject.id), 4);
  await drop();
  await see("[Shop] shop [Trials] lab - wsl main");
  // It never goes above the first group.
  await hold(project.id, ".sidebar__header", 0);
  await page.keyboard.press("Escape");
  await drop();
  await see("[Shop] shop [Trials] lab - wsl main");
});

it("drops a project on a folded group, which opens if it is held there", async () => {
  await group("Trials").locator(".group__fold").click();
  await see("[Shop] shop [Trials] - wsl main");
  const head = ".group:nth-child(2) .group__name";
  await hold(linuxProject.id, head, 0);
  await drop();
  await see("[Shop] shop [Trials] - main");
  await until("saved", async () => (await saved()).join() === "Shop/shop,Trials/lab,Trials/wsl,main");

  await hold(project.id, head, 0);
  // What is dragged must not be covered: the preview comes earlier than the group opens.
  await page.evaluate(() => {
    document.addEventListener(
      "toggle",
      ({ target }) =>
        // Not on the preview itself: it is gone when the group is open.
        target instanceof HTMLElement &&
        target.matches(".preview:popover-open") &&
        document.documentElement.setAttribute("data-covered", ""),
      { capture: true },
    );
  });
  await page.mouse.move((await middle(head)).x + 2, (await middle(head)).y);
  await until("it is open", async () => (await card(lab.id).count()) === 1);
  expect(await page.locator("html[data-covered]").count()).toBe(0);
  await drop();
  await see("[Shop] shop [Trials] main lab wsl -");
  await until("saved", async () => (await saved()).join() === "Shop/shop,Trials/main,Trials/lab,Trials/wsl");
});

it("takes the row of a folded group from above as well, and folds it again after Esc", async () => {
  const head = ".group:nth-child(2) .group__name";
  await group("Trials").locator(".group__fold").click();
  await see("[Shop] shop [Trials] -");
  const { height } = await middle(".group:nth-child(2) .group__bar");
  // Wherever on the row the pointer is.
  for (const by of [2 - height / 2, 0, height / 2 - 2]) {
    await hold(shop.id, head, by);
    expect(await group("Trials").locator("[data-aim]").count()).toBe(1);
    await page.keyboard.press("Escape");
    await drop();
    await see("[Shop] shop [Trials] -");
  }
  await hold(shop.id, head, 0);
  await until("it is open", async () => (await card(lab.id).count()) === 1);
  await page.keyboard.press("Escape");
  await drop();
  await see("[Shop] shop [Trials] -");
  await hold(shop.id, head, 0);
  await drop();
  await see("[Shop] [Trials] -");
  await until("saved", async () => (await saved()).join() === "Trials/main,Trials/lab,Trials/wsl,Trials/shop");
  await stage.call("placeProjects", (await stage.call("getState")).groups[0].id, [shop.id]);
  await see("[Shop] shop [Trials] -");

  // The same for an open group without projects.
  const empty = await stage.call("addGroup", { name: "Empty", icon: "star", color: "#5b8def", projectIds: [] });
  await see("[Shop] shop [Trials] [Empty] -");
  const row = await middle(".group:nth-child(3) .group__head");
  await hold(shop.id, ".group:nth-child(3) .group__head", row.height / 2 - 3);
  await drop();
  await see("[Shop] [Trials] [Empty] shop -");
  await stage.call("placeProjects", (await stage.call("getState")).groups[0].id, [shop.id]);
  await stage.call("removeGroup", empty.id);
  await group("Trials").locator(".group__fold").click();
  await see("[Shop] shop [Trials] main lab wsl -");
});

it("shows in the row of a folded group what the agents of its projects do, and leads to them", async () => {
  const chat = await stage.call("openChat", project.id, {});
  await stage.call("setActiveTab", project.id, chat.id);
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("ask");
  await field.press("Enter");
  await until("the question", async () => (await stage.tabState(chat)) === "attention");
  await stage.call("setActiveProject", shop.id);
  const trials = group("Trials");
  expect(await trials.locator(".group__sign").count()).toBe(0);
  await trials.locator(".group__fold").click();
  const sign = trials.getByRole("button", { name: /^Agents waiting for an answer: 1/ });
  expect(await sign.getAttribute("aria-label")).toBe(`Agents waiting for an answer: 1\n${project.name}`);
  // At the right end of the only row of the group.
  const [place, row, name] = await Promise.all(
    [sign, trials.locator(".group__bar"), trials.locator(".group__name")].map((one) => one.boundingBox()),
  );
  if (!place || !row || !name) throw new Error("Not seen");
  expect(place.x).toBeGreaterThan(row.x + row.width / 2);
  expect(place.y + place.height).toBeLessThanOrEqual(row.y + row.height);
  // The pointer over the row shows the projects inside.
  const preview = page.locator(".preview--group:popover-open");
  await page.mouse.move(700, 500);
  await trials.locator(".group__name").hover();
  await preview.waitFor();
  const shown = ["Trials", project.name, lab.name, linuxProject.name];
  expect(await preview.locator(".preview__title").allInnerTexts()).toEqual(shown);
  // The same listener that has seen nothing during the drag sees this one.
  expect(await page.locator("html[data-covered]").count()).toBe(1);
  expect(await preview.getByRole("img", { name: "Agents waiting for an answer: 1" }).count()).toBe(1);
  await stage.shot("group-folded");
  await page.mouse.move(700, 500);
  await preview.waitFor({ state: "hidden" });
  // An open group hides nothing.
  await group("Shop").locator(".group__name").hover();
  await page.waitForTimeout(600);
  expect(await preview.count()).toBe(0);
  await sign.click();
  await until("the project", async () => (await stage.call("getState")).activeProjectId === project.id);
  await trials.locator(".group__head--active").waitFor();
});

it("keeps the sign of a folded group in the narrow panel", async () => {
  await stage.call("updateSettings", { leftNarrow: true });
  await page.mouse.move(700, 500);
  await page.locator(".sidebar__body--icons").waitFor();
  const boxOf = async (selector: string) => {
    const box = await page.locator(selector).first().boundingBox();
    assert(box, selector);
    return { start: box.x, end: box.x + box.width };
  };
  const SIGN = ".sidebar__list button.group__sign .project-sign";
  const PICTURE = ".sidebar__list [data-folded] .group-icon";
  const [panel, sign, picture] = [await boxOf(".sidebar"), await boxOf(SIGN), await boxOf(PICTURE)];
  expect(sign.start).toBeGreaterThan(panel.start);
  expect(sign.end).toBeLessThan(panel.end);
  // At the corner of the picture, also at the other edge of the window.
  expect(sign.start).toBeLessThan(picture.end);
  expect(sign.end).toBeGreaterThan(picture.end);
  await stage.shot("sidebar-narrow-group");
  await stage.call("updateSettings", { arrangement: "files-main-projects" });
  await page.locator(".sidebar--right .sidebar__body--icons").waitFor();
  const [signThere, pictureThere] = [await boxOf(SIGN), await boxOf(PICTURE)];
  expect(signThere.start).toBeLessThan(pictureThere.start);
  expect(signThere.end).toBeGreaterThan(pictureThere.start);
  expect(signThere.end).toBeLessThan(pictureThere.end);
  await stage.call("updateSettings", { arrangement: "projects-main-files" });
  await page.locator(".sidebar--left .sidebar__body--icons").waitFor();

  // Without the pointer, which would open the panel. With the bars in the list, the icon of a project has the one of its agent below it.
  const fold = () =>
    group("Trials")
      .locator(".group__fold")
      .evaluate((one: HTMLElement) => one.click());
  await fold();
  const [whole, agent, path] = [
    await boxOf(`[data-sort-id="${project.id}"] .project-icon`),
    await boxOf(`[data-sort-id="${project.id}"] .agent-sign`),
    await boxOf(`[data-sort-id="${project.id}"] .project__path`),
  ];
  // The agent stands between the icon of the project and its path.
  expect(agent.start).toBeGreaterThan(whole.end);
  expect(agent.end).toBeLessThanOrEqual(path.start);
  const work = await boxOf(`[data-sort-id="${project.id}"] .project-sign`);
  expect(work.end - work.start).toBe(10);
  const agentIcon = card(project.id).locator(".usage .provider-icon");
  await stage.call("updateSettings", { usageInProjects: true });
  await agentIcon.waitFor();
  expect(await agentIcon.evaluate((one) => one.checkVisibility({ opacityProperty: true }))).toBe(true);
  const [under, above] = [
    await agentIcon.boundingBox(),
    await card(project.id).locator(".project__icon").boundingBox(),
  ];
  expect(under?.x).toBe(above?.x);
  const percent = card(project.id).locator(".usage__part").first();
  expect(await percent.evaluate((one) => one.checkVisibility({ opacityProperty: true }))).toBe(false);
  await stage.shot("sidebar-narrow-agents");
  await fold();
  await stage.call("updateSettings", { leftNarrow: false });
  await page.locator(".sidebar__body--icons").waitFor({ state: "detached" });
});

it("changes the order of the groups and removes one without its projects", async () => {
  const from = await middle(".group:nth-child(2) .group__name");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, 1, { steps: 10 });
  await drop();
  await see("[Trials] [Shop] shop -");
  await until("saved", async () => (await saved()).join() === "Trials/main,Trials/lab,Trials/wsl,Shop/shop");

  await button("Actions for the group Trials").click();
  await item("Remove the group…").click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await see("[Shop] shop - main lab wsl");

  await button("Actions for the group Shop").click();
  await item("Name, icon and projects…").click();
  const dialog = page.getByRole("dialog", { name: "Group" });
  await dialog.getByRole("checkbox", { name: "shop" }).uncheck();
  await dialog.getByRole("button", { name: "Save" }).click();
  await group("Shop").getByText("No active projects").waitFor();
  await see("[Shop] - shop main lab wsl");
  expect(stage.problems).toEqual([]);
});
