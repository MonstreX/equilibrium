import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { DISTRO, inLinux, isLinux, LINUX, startStage, until } from "./harness";

const stage = await startStage("create-project");
const { page, folder, linuxFolder } = stage;
const place = dirname(folder);
const dialog = page.getByRole("dialog", { name: "New project" });
const field = (name: string) => dialog.getByRole("textbox", { name });
const nameField = field("Name of the project and its folder");
const placeField = field("Create in the folder");
const button = (name: string) => dialog.getByRole("button", { name, exact: true });
const projects = async () => (await stage.call("getState")).projects;

async function open(): Promise<void> {
  await page.getByRole("button", { name: "Add project" }).click();
  const entries = page.locator(".menu:popover-open").getByRole("button");
  expect(await entries.first().innerText()).toBe("Create project…");
  await entries.first().click();
  await dialog.waitFor();
}
/** Linux has no systems inside of it, so there is no choice there. */
const inHost = async () => {
  const systems = dialog.getByRole("combobox", { name: "System" });
  if (!isLinux) await systems.selectOption(host.env);
  expect(await systems.count()).toBe(isLinux ? 0 : 1);
};

it("makes a folder beside the last project and opens it", async () => {
  await open();
  await inHost();
  // The projects of the test lie in different folders; that of Linux is the last one there.
  if (!isLinux) expect(await placeField.inputValue()).toBe(place);
  await placeField.fill(place);
  // The name has the focus at the beginning and says at once what it cannot be.
  await nameField.fill("a/b");
  await dialog.getByText("A folder cannot have this name.").waitFor();
  expect(await button("Create").isDisabled()).toBe(true);
  await nameField.fill("Лавка");
  await dialog.getByText(`This folder will be created: ${join(place, "Лавка")}`).waitFor();
  await dialog.getByRole("checkbox", { name: "Create a git repository" }).check();
  await stage.shot("create-project");
  await page.keyboard.press("Enter");
  await dialog.waitFor({ state: "detached" });
  await page.locator(".project--active", { hasText: "Лавка" }).waitFor();
  expect(readdirSync(join(place, "Лавка"))).toEqual([".git"]);
  expect((await projects()).at(-1)).toMatchObject({ name: "Лавка", path: join(place, "Лавка"), env: host.env });
});

it("offers to add a folder that is there, and changes nothing in it", async () => {
  mkdirSync(join(place, "ready"));
  writeFileSync(join(place, "ready", "file"), "mine");
  await open();
  await inHost();
  expect(await placeField.inputValue()).toBe(place);
  await nameField.fill("ready");
  await button("Create").click();
  await dialog.getByText(`The folder ${join(place, "ready")} is there already.`).waitFor();
  await stage.shot("create-project-there");
  // With another name it is an ordinary new folder again.
  await nameField.fill("ready 2");
  await button("Create").waitFor();
  await nameField.fill("ready");
  await button("Add this folder").click();
  await dialog.waitFor({ state: "detached" });
  await until("the project", async () => (await projects()).at(-1)?.name === "ready");
  expect(readdirSync(join(place, "ready"))).toEqual(["file"]);
  expect(existsSync(join(place, "ready 2"))).toBe(false);
});

it("stays open with a message if the place is not there", async () => {
  await open();
  await inHost();
  await placeField.fill(join(place, "none"));
  await nameField.fill("a");
  await button("Create").click();
  await dialog.getByText(`Folder not found: ${join(place, "none")}`).waitFor();
  await dialog.getByRole("button", { name: "Close message" }).click();
  expect(await nameField.inputValue()).toBe("a");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

it.runIf(!isLinux)("makes a folder in WSL, in a place chosen from the list", async () => {
  inLinux(`mkdir -p ${linuxFolder}/work`);
  await open();
  await dialog.getByRole("combobox", { name: "System" }).selectOption(LINUX);
  await placeField.fill(linuxFolder);
  await button("Choose…").click();
  const folders = page.getByRole("dialog", { name: `Folder in ${DISTRO}` });
  await folders.getByRole("button", { name: "work", exact: true }).click();
  await folders.getByRole("button", { name: "Choose this folder" }).click();
  await folders.waitFor({ state: "detached" });
  expect(await placeField.inputValue()).toBe(`${linuxFolder}/work`);
  // A name that Windows cannot reach.
  await nameField.fill("a:b");
  expect(await button("Create").isDisabled()).toBe(true);
  await nameField.fill("new one");
  await dialog.getByRole("checkbox", { name: "Create a git repository" }).check();
  await button("Create").click();
  await dialog.waitFor({ state: "detached" });
  await page.locator(".project--active", { hasText: "new one" }).waitFor();
  expect(inLinux(`ls -A '${linuxFolder}/work/new one'`).trim()).toBe(".git");
  expect((await projects()).at(-1)).toMatchObject({ env: LINUX, path: `${linuxFolder}/work/new one` });

  // The same folder once more, and one without the right to write.
  await open();
  await dialog.getByRole("combobox", { name: "System" }).selectOption(LINUX);
  expect(await placeField.inputValue()).toBe(`${linuxFolder}/work`);
  await nameField.fill("new one");
  await button("Create").click();
  await button("Add this folder").waitFor();
  await placeField.fill("/proc");
  await button("Create").click();
  await dialog.getByText("Could not create the folder /proc/new one").waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

it.runIf(!isLinux)("makes a folder in WSL behind a link, which Windows does not follow", async () => {
  inLinux(`mkdir ${linuxFolder}/real && ln -s ${linuxFolder}/real ${linuxFolder}/link`);
  await open();
  await dialog.getByRole("combobox", { name: "System" }).selectOption(LINUX);
  await placeField.fill(`${linuxFolder}/link`);
  await nameField.fill("behind");
  await button("Create").click();
  await dialog.waitFor({ state: "detached" });
  expect((await projects()).at(-1)).toMatchObject({ env: LINUX, path: `${linuxFolder}/real/behind` });
});

it.runIf(!isLinux)("lists the home folder if the place is not there, and keeps what is typed meanwhile", async () => {
  await open();
  await dialog.getByRole("combobox", { name: "System" }).selectOption(LINUX);
  await placeField.fill("/nowhere");
  await button("Choose…").click();
  const folders = page.getByRole("dialog", { name: `Folder in ${DISTRO}` });
  await folders.getByRole("textbox", { name: "Path" }).fill("/tmp");
  await folders.locator('.folder-list[aria-busy="false"]').waitFor();
  await folders.getByText("Could not open the folder /nowhere").waitFor();
  await folders.getByRole("button", { name: "bin", exact: true }).waitFor();
  expect(await folders.getByRole("textbox", { name: "Path" }).inputValue()).toBe("/tmp");
  await folders.getByRole("button", { name: "Choose this folder" }).click();
  expect(await placeField.inputValue()).toBe("/tmp");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});
