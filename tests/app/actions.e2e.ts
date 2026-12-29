import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "playwright-core";
import { expect, it } from "vitest";
import { startStage, until } from "./harness";

const stage = await startStage("actions", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project } = stage;
await stage.call("openChat", project.id, {});

const cards = page.locator(".tool-card");
const lines = page.locator(".tool-group__line");
const log = page.getByRole("log");
const turned = (line: Locator) =>
  line
    .locator(".chevron")
    .first()
    .evaluate((arrow) => getComputedStyle(arrow).rotate);
const coloured = (inside: Locator) => inside.locator("span[style*=color]").first().waitFor();

async function begin(): Promise<void> {
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("many");
  await field.press("Enter");
}

it("shows actions one by one while the agent works and folds them afterwards", async () => {
  await begin();
  await until("two actions", async () => (await cards.count()) >= 2);
  expect(await lines.count()).toBe(0);
  await stage.shot("actions-running");
  await log.getByText("All is done.").waitFor();
  await until("one line", async () => (await lines.count()) === 1);
  expect(await cards.count()).toBe(0);
  expect((await lines.innerText()).replace(/\s+/g, " ").trim()).toBe("4 actions: 2 commands, 1 read, 1 edit 1 failed");
  await stage.shot("actions-folded");
});

it("shows whether a line is open and colours what is in it", async () => {
  expect(await turned(lines)).toBe("none");
  await lines.click();
  expect(await lines.getAttribute("aria-expanded")).toBe("true");
  await until("the arrow points down", async () => (await turned(lines)) === "90deg");
  expect(await cards.count()).toBe(4);

  const [command, reading, edit] = [cards.nth(0), cards.nth(1), cards.nth(2)];
  const summary = edit.locator("summary");
  expect(await turned(summary)).toBe("none");
  await summary.click();
  await until("the arrow of the action", async () => (await turned(summary)) === "90deg");
  await coloured(edit.locator(".diff__line--added"));
  await coloured(edit.locator(".diff__line--removed"));
  expect(await edit.locator(".diff__line--added").innerText()).toContain('let fresh = "two";');

  await reading.locator("summary").click();
  await coloured(reading.locator(".tool-output__text"));
  expect(await reading.locator(".tool-output__number").allInnerTexts()).toEqual(["41", "42", "43"]);
  await command.locator("summary").click();
  await coloured(command.locator(".tool-output__text").first());
  await stage.shot("actions-open");

  await summary.click();
  await until("the arrow points to the side", async () => (await turned(summary)) === "none");
  await lines.click();
  expect(await cards.count()).toBe(0);
});

it("does not close over an action the user reads", async () => {
  await begin();
  await until("an action", async () => (await cards.count()) >= 1);
  await cards.first().locator("summary").click();
  await until("the line", async () => (await lines.count()) === 2);
  expect(await lines.last().getAttribute("aria-expanded")).toBe("true");
  expect(await cards.first().getAttribute("open")).not.toBeNull();
  expect(await cards.count()).toBe(4);
  expect(stage.problems).toEqual([]);
});

it("folds the actions of a conversation that is opened again", async () => {
  const { tabs } = await stage.call("getState");
  await stage.call("closeTab", tabs[0].id);
  const { sessions } = await stage.call("listSessions", { projectId: project.id }, "claude");
  await stage.call("openChat", project.id, { sessionId: sessions[0].sessionId });
  await until("both lines", async () => (await lines.count()) === 2);
  expect(await cards.count()).toBe(0);
});

it("does not close over a thought the user reads", async () => {
  await begin();
  const thought = page.locator(".thinking");
  await thought.locator("summary").click();
  await until("the line", async () => (await lines.count()) === 3);
  expect(await lines.last().getAttribute("aria-expanded")).toBe("true");
  expect(await thought.getAttribute("open")).not.toBeNull();
  expect(await thought.innerText()).toContain("The value is old.");
  expect(stage.problems).toEqual([]);
});
