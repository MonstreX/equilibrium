import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { SHELL, startStage, until } from "./harness";

const stage = await startStage("inactive", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project, folder } = stage;
mkdirSync(join(folder, "shop"));
const shop = await stage.call("addProject", { env: host.env, path: join(folder, "shop") });
const group = await stage.call("addGroup", { name: "Work", icon: "star", color: "#5b8def", projectIds: [shop.id] });

const card = (id: string) => page.locator(`.project[data-sort-id="${id}"]`);
const section = page.getByRole("region", { name: "Inactive" });
const head = section.locator(".inactive__head");
const row = (name: string) => section.getByRole("button", { name: `Make ${name} active` });
const item = (name: string) => page.locator(".menu:popover-open").getByRole("button", { name, exact: true });
const question = page.getByRole("dialog");
const isAside = async (id: string) =>
  (await stage.call("getState")).projects.find((one) => one.id === id)?.inactive === true;
const field = page.getByRole("textbox", { name: "Message", exact: true });

const chat = await stage.call("openChat", shop.id, {});
const shell = await stage.call("openTerminal", shop.id, { shell: SHELL });

it("stops everything in the project after a question, and keeps its tabs", async () => {
  await stage.call("setActiveTab", shop.id, shell.id);
  await until("the shell", async () => (await stage.tabState(shell)) === "idle");
  await stage.call("setActiveTab", shop.id, chat.id);
  await field.fill("hello");
  await field.press("Enter");
  await page.locator(".chat").getByText("hello").first().waitFor();
  await until("the answer", async () => (await stage.tabState(chat)) === "idle");
  await field.fill("ask");
  await field.press("Enter");
  await until("the question", async () => (await stage.tabState(chat)) === "attention");

  await card(shop.id).locator(".project__select").click({ button: "right" });
  await item("Make inactive").click();
  await question.getByText("This will be stopped:").waitFor();
  await question.getByRole("button", { name: "Cancel" }).click();
  expect(await isAside(shop.id)).toBe(false);
  await card(shop.id).locator(".project__select").click({ button: "right" });
  await item("Make inactive").click();
  await question.getByRole("button", { name: "Make inactive" }).click();

  await until("it is put aside", () => isAside(shop.id));
  await until("nothing runs", async () => Object.keys(await stage.call("getTabStates")).length === 0);
  const { activeProjectId, tabs } = await stage.call("getState");
  expect(activeProjectId).not.toBe(shop.id);
  expect(tabs.map(({ id }) => id)).toEqual([chat.id, shell.id]);
  expect(await card(shop.id).count()).toBe(0);
  // No sign of a question that is not there any more.
  expect(await page.locator(".project-sign--attention").count()).toBe(0);
});

it("shows in the list what the project holds, and brings it back into its group", async () => {
  await head.click();
  await section.getByText("Work").waitFor();
  await row("shop").hover();
  const preview = page.locator(".preview:popover-open");
  await preview.waitFor();
  expect(await preview.locator(".preview__tab").count()).toBe(2);
  const saved = (await stage.call("getState")).tabs[0];
  // The answer without the marks of its text.
  expect(saved.kind === "chat" && saved.last).toMatch(/^profile \.claude\s+got: hello/);
  await preview.getByText("got: hello").waitFor();
  await stage.shot("inactive");

  await row("shop").click();
  await until("it is back", async () => !(await isAside(shop.id)));
  await card(shop.id).waitFor();
  expect((await stage.call("getState")).projects.find(({ id }) => id === shop.id)?.groupId).toBe(group.id);
  await head.getByText("0").waitFor();
  expect(await page.locator(".preview:popover-open").count()).toBe(0);
  // The conversation goes on where it was.
  await page.locator(".chat").getByText("hello").first().waitFor();
  await field.fill("hello again");
  await field.press("Enter");
  await until("the answer", async () => (await stage.tabState(chat)) === "idle");
  await page.locator(".tab-label", { hasText: shell.title }).click();
  await until("a new shell", async () => (await stage.tabState(shell)) === "idle");
});

it("takes a project that is dropped on it, and nothing after Esc", async () => {
  const middle = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    if (!box) throw new Error(`Not seen: ${selector}`);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const hold = async () => {
    const from = await middle(`.project[data-sort-id="${project.id}"] .project__name`);
    const to = await middle(".inactive__head");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    expect(await page.locator(".inactive[data-aim]").count()).toBe(1);
  };
  await hold();
  await stage.shot("inactive-drag");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await until("the end", async () => (await page.locator("[data-sorting], [data-aim]").count()) === 0);
  expect(await isAside(project.id)).toBe(false);
  for (let count = 0; count < 8; count++) await stage.call("openBrowser", project.id);
  await hold();
  await page.mouse.up();
  await until("it is put aside", () => isAside(project.id));
  await row(project.name).hover();
  const preview = page.locator(".preview:popover-open");
  await preview.getByText("More tabs: 2").waitFor();
  expect(await preview.evaluate((box) => box.scrollHeight - box.clientHeight)).toBe(0);
  await stage.shot("inactive-many");
  // Its folder leads back to it.
  await stage.call("addProject", { env: host.env, path: folder });
  expect(await isAside(project.id)).toBe(false);
  await card(project.id).waitFor();
  expect(stage.problems).toEqual([]);
});
