import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startStage, until } from "./harness";

const stage = await startStage("chat-background", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project } = stage;
const { id } = await stage.call("openChat", project.id, {});

const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const log = () => stage.page.getByRole("log").innerText();
const state = async () => (await stage.call("getTabStates"))[id];
const panel = () => stage.page.getByRole("region", { name: "In the background" });
const rows = async () => (await panel().getByRole("listitem").allInnerTexts()).map((row) => row.replace(/\s+/g, " "));
const ring = () => stage.page.getByRole("banner").getByTitle(/with work in the background: 1/);
async function say(text: string, answer: string): Promise<void> {
  await field().fill(text);
  await stage.page.keyboard.press("Enter");
  await until(`"${answer}"`, async () => (await log()).includes(answer));
}

it("shows what goes on after the answer, in a panel that folds", async () => {
  await say("background", "Both go on.");
  await until("the end of the answer", async () => (await state()) === "background");
  const [agent, command, ...others] = await rows();
  expect(agent).toMatch(/Subagent Look through the logs Read 12K tokens 0:\d\d Stop/);
  expect(command).toMatch(/Command npm run dev 0:\d\d Stop/);
  assert.deepEqual(others, []);
  // The user sees the kind, not only a screen reader.
  expect((await panel().getByText("Subagent", { exact: true }).boundingBox())?.width).toBeGreaterThan(20);
  await ring().waitFor();
  await stage.page.locator(".tab-icon--background").waitFor();
  // The answer itself is over.
  assert.equal(await stage.page.locator(".working, .work-line__word").count(), 0);
  await stage.shot("chat-background");
  const line = panel().getByRole("button", { name: /^In the background/ });
  await line.click();
  expect(await line.innerText()).toMatch(/In the background\s+1 agent, 1 command\s+Look through the logs/);
  await line.click();
});

it("asks before a tab with such work is closed", async () => {
  await stage.page.getByRole("button", { name: /^Close background/ }).click();
  await stage.page.getByText("still has work in the background").waitFor();
  await stage.page.getByRole("button", { name: "Cancel" }).click();
});

it("stops one piece of the work and goes when all have ended", async () => {
  await panel().getByRole("button", { name: "Stop: npm run dev" }).click();
  await until("one is left", async () => (await rows()).length === 1);
  assert.equal(await state(), "background");
  await say("settle", "The background is quiet.");
  await panel().waitFor({ state: "detached" });
  await until("the agent rests", async () => (await state()) === "idle");
  await ring().waitFor({ state: "detached" });
});

it("forgets the work together with its agent", async () => {
  await say("background", "Both go on.");
  await panel().waitFor();
  await stage.call("chatRestart", id);
  await panel().waitFor({ state: "detached" });
  await until("the agent rests", async () => (await state()) === "idle");
});
