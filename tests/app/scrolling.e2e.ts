import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { by, SHELL, startStage, until } from "./harness";

/** Scroll bars are thin, and still can be caught with the mouse. */
const stage = await startStage("scrolling");
const { page, project, folder } = stage;
for (let index = 10; index < 90; index++) writeFileSync(join(folder, `file-${index}.txt`), "text\n");
const line = `const value = "${"long ".repeat(80)}";`;
writeFileSync(join(folder, "code.ts"), Array.from({ length: 300 }, () => line).join("\n"));

/** Everything in the window that has a bar at its right side, and how wide the bar is. */
const bars = () =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((one) => one.scrollHeight > one.clientHeight && one.offsetWidth > one.clientWidth && one.clientWidth > 0)
      .filter((one) => /auto|scroll/.test(getComputedStyle(one).overflowY))
      .map((one) => {
        const { borderInlineStartWidth, borderInlineEndWidth } = getComputedStyle(one);
        const borders = Number.parseFloat(borderInlineStartWidth) + Number.parseFloat(borderInlineEndWidth);
        const { right, top } = one.getBoundingClientRect();
        return { width: one.offsetWidth - one.clientWidth - borders, right, top };
      }),
  );
async function drag(x: number, y: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 150, { steps: 5 });
  await page.mouse.up();
}

it("has thin bars in lists and in files, which follow the mouse", async () => {
  await stage.call("setActiveProject", project.id);
  await stage.call("openFile", project.id, "code.ts");
  const found = await until("the bars", async () => {
    const all = await bars();
    return all.length >= 2 ? all : undefined;
  });
  expect(new Set(found.map(({ width }) => width))).toEqual(new Set([10]));
  await stage.shot("scrolling");
  const scrolled = () =>
    page.evaluate(() => [...document.querySelectorAll("body *")].filter((one) => one.scrollTop > 50).length);
  const before = await scrolled();
  for (const { right, top } of found) await drag(right - 5, top + 12);
  await expect.poll(scrolled).toBeGreaterThanOrEqual(before + found.length);
});

it("has the same bar in a terminal", async () => {
  const tab = await stage.openShell(project, SHELL);
  await stage.showTab(tab);
  await stage.type(by("1..300", "seq 300"));
  // Not the echo of the command: the numbers themselves, and the prompt after them.
  await until("the numbers", async () => /\n299\s+300\s+\S/.test(await stage.output(tab)));
  const slider = page.locator(".terminal-view--current:not([hidden]) .scrollbar.vertical > .slider");
  const look = () =>
    slider.evaluate((one) => {
      const { backgroundClip, borderInlineStartWidth, borderInlineEndWidth } = getComputedStyle(one);
      const borders = Number.parseFloat(borderInlineStartWidth) + Number.parseFloat(borderInlineEndWidth);
      return { backgroundClip, seen: (one as HTMLElement).offsetWidth - borders };
    });
  await expect.poll(look).toEqual({ backgroundClip: "padding-box", seen: 4 });
  // The bar fades away after the output and takes no mouse then. It comes back when the pointer moves in the terminal.
  await page.mouse.move(600, 300);
  await page.mouse.move(620, 320);
  await page.locator(".terminal-view--current:not([hidden]) .visible.scrollbar.vertical").waitFor();
  const box = await slider.boundingBox();
  assert(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await expect.poll(look).toEqual({ backgroundClip: "padding-box", seen: 6 });
  await stage.shot("scrolling-terminal");
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 100, { steps: 5 });
  await page.mouse.up();
  const after = await slider.boundingBox();
  assert(after);
  expect(after.y).toBeLessThan(box.y - 50);
  await stage.call("updateSettings", { theme: "paper" });
  await stage.shot("scrolling-light");
  expect(stage.problems).toEqual([]);
});
