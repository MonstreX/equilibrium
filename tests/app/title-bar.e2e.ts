import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { ARRANGEMENTS } from "../../src/shared/arrangement";
import { startStage, until } from "./harness";

const stage = await startStage("title-bar");
const { page, project } = stage;
const bar = page.getByRole("banner");
const git = (...args: string[]) =>
  execFileSync("git", ["-C", project.path, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    windowsHide: true,
  });

it("stands over everything and leaves the place of the buttons to Windows", async () => {
  await stage.call("setActiveProject", project.id);
  const box = await bar.boundingBox();
  const last = await bar.getByRole("button", { name: "Hide files" }).boundingBox();
  assert.ok(box && last);
  expect(box).toMatchObject({ x: 0, y: 0 });
  expect(box.height).toBeGreaterThan(28);
  // The three buttons of Windows need about 140 pixels.
  const free = box.width - last.x - last.width;
  expect(free).toBeGreaterThan(90);
  expect(free).toBeLessThan(220);
  // The rest begins below it, and nothing hangs out of the window.
  const rest = await page.locator(".workspace").boundingBox();
  assert.ok(rest);
  expect([rest.y, rest.y + rest.height]).toEqual([box.height, await page.evaluate(() => innerHeight)]);
});

it("shows the changed lines of the project and opens git", async () => {
  git("init", "-q");
  writeFileSync(join(project.path, "a.txt"), "one\ntwo\nthree\n");
  git("add", ".");
  git("commit", "-q", "-m", "first");
  writeFileSync(join(project.path, "a.txt"), "one\n2\n3\n4\n");
  const lines = bar.getByTitle(/^.*\nLines added and removed/);
  await until("the numbers", async () => /±\s*\+3\s*−2/.test(await lines.innerText().catch(() => "")), 15_000);
  await bar.getByRole("button", { name: "Hide files" }).click();
  await lines.click();
  await page.getByRole("button", { name: "Git", exact: true, pressed: true }).waitFor();
  await stage.shot("title-bar-dark");
});

it("hides and shows the panels from one place", async () => {
  const projects = page.getByRole("complementary", { name: "Projects" });
  await bar.getByRole("button", { name: "Hide projects" }).click();
  await projects.waitFor({ state: "detached" });
  await bar.getByRole("button", { name: "Show projects" }).click();
  await projects.waitFor();
});

it("has the settings in the lower left corner, however the panels stand", async () => {
  const button = page.getByRole("button", { name: "Settings" });
  const places = async () => {
    const [box, window] = [await button.boundingBox(), await page.evaluate(() => [innerWidth, innerHeight])];
    return box && box.x < 10 && window[1] - box.y - box.height < 10 && box.x + box.width < window[0] / 2;
  };
  const shown = { leftHidden: false, rightHidden: false, statusBar: true };
  for (const arrangement of ARRANGEMENTS) {
    for (const hidden of [{}, { leftHidden: true }, { rightHidden: true }, { leftHidden: true, rightHidden: true }]) {
      await stage.call("updateSettings", { ...shown, ...hidden, arrangement });
      await until(`the corner of ${arrangement} ${JSON.stringify(hidden)}`, places);
      expect(await button.count()).toBe(1);
    }
  }
  await stage.shot("settings-corner");
  await stage.call("updateSettings", { statusBar: false });
  await until("the corner without the status bar", places);
  await button.click();
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await page.keyboard.press("Escape");
  await stage.call("updateSettings", { ...shown, arrangement: "projects-main-files" });
});

it("grows with the size of the interface", async () => {
  const height = async () => (await bar.boundingBox())?.height ?? 0;
  const before = await height();
  await stage.call("updateSettings", { uiFontSize: 39 });
  await until("a higher bar", async () => (await height()) > before * 2.5);
  const icon = await bar.getByRole("button", { name: /^(Hide|Show) files$/ }).boundingBox();
  assert.ok(icon);
  expect(icon.y).toBeGreaterThan(0);
  expect(icon.y + icon.height).toBeLessThan(await height());
  await stage.call("updateSettings", { uiFontSize: 13 });
  await until("the former height", async () => (await height()) === before);
});

it("names the window and takes the colours of a light theme", async () => {
  const title = await stage.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
  assert.equal(title, "Equilibrium");
  const colour = () => bar.evaluate((element) => getComputedStyle(element).backgroundColor);
  const dark = await colour();
  await stage.call("updateSettings", { theme: "paper" });
  await until("the light theme", async () => (await colour()) !== dark);
  await stage.shot("title-bar-light");
});
