import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startStage, until } from "./harness";

const stage = await startStage("chat-aside", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project, page } = stage;
const { id } = await stage.call("openChat", project.id, {});

const field = () => page.getByRole("textbox", { name: "Message", exact: true });
const log = () => page.getByRole("log").innerText();
const state = async () => (await stage.call("getTabStates"))[id];
const panel = page.getByRole("region", { name: "Side question", exact: true });
const exchanges = () => panel.getByRole("listitem");
async function say(text: string): Promise<void> {
  await field().fill(text);
  await page.keyboard.press("Enter");
}

it("tells how to ask when there is no question", async () => {
  await say("/btw");
  await panel.getByText("Write the question after the command").waitFor();
  assert.equal(await field().inputValue(), "/btw ");
  // Once more, now that the space is there, and with the button: the caret stays behind it.
  await page.getByRole("button", { name: "Send" }).click();
  await page.keyboard.type("what now");
  assert.equal(await field().inputValue(), "/btw what now");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  await field().fill("");
});

it("answers beside the work, and knows the questions before", async () => {
  await say("slow");
  await until("the agent works", async () => (await state()) === "working");
  const before = await log();
  await say("/btw what is\ndone?");
  await panel.getByText("after []").waitFor();
  assert.equal(await field().inputValue(), "");
  await say("/btw and then?");
  await until(
    "the second answer",
    async () => (await exchanges().allInnerTexts()).at(-1)?.includes("= aside") ?? false,
  );
  const [first, second] = await exchanges().allInnerTexts();
  expect(first).toContain("aside what is");
  expect(second).toContain("after [what is done? = aside what is done? after []]");
  // Neither the conversation nor the work of the agent has noticed anything.
  assert.equal(await log(), before);
  assert.equal(await state(), "working");
  await stage.shot("chat-aside");
});

it("copies an answer", async () => {
  // The clipboard belongs to the user of this computer.
  await stage.app.evaluate(({ clipboard }) => {
    clipboard.writeText = async (text) => void Object.assign(globalThis, { copied: text });
  });
  const copy = exchanges().first().getByRole("button", { name: "Copy", exact: true });
  await copy.waitFor();
  const [button, box] = await Promise.all([copy.boundingBox(), panel.boundingBox()]);
  assert.ok(button && box && button.x >= box.x && button.x + button.width <= box.x + box.width);
  await copy.click();
  const copied = () => stage.app.evaluate(() => (globalThis as { copied?: string }).copied);
  await until("the copy", async () => (await copied()) === "aside **what is\ndone?** after []");
});

it("tells the reason when there is no answer, and does not take it for one", async () => {
  await say("/btw refused");
  await panel.getByText("No answer: Unsupported control request subtype").waitFor();
  await say("/btw limit");
  await panel.getByText("No answer: (API error: 429 the limit)").waitFor();
  assert.equal(await exchanges().count(), 4);
  assert.equal(await exchanges().last().getByRole("button").count(), 0);
  await stage.shot("chat-aside-failed");
  await say("/btw third");
  await until("the answer", async () => /third after/.test(await exchanges().last().innerText()));
  expect(await exchanges().last().innerText()).not.toMatch(/refused|limit/);
});

it("shows another page over the answers and comes back to them", async () => {
  await say("/status");
  const status = page.getByRole("region", { name: "Status", exact: true });
  await status.waitFor();
  assert.equal(await panel.count(), 0);
  await page.keyboard.press("Escape");
  await status.waitFor({ state: "detached" });
  assert.equal(await exchanges().count(), 5);
});

it("does not leave pictures out without a word", async () => {
  await field().evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File(["x"], "a.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await page.locator(".composer .pictures__image").waitFor();
  await say("/btw what is this?");
  await page.getByText("A side question cannot have pictures.").waitFor();
  assert.equal(await field().inputValue(), "/btw what is this?");
  assert.equal(await exchanges().count(), 5);
  await page.locator(".composer .pictures").getByRole("button", { name: "Remove picture" }).click();
  await page.locator(".composer .pictures__image").waitFor({ state: "detached" });
  await field().fill("");
});

it("closes with Esc, gives the question up and lets the agent work", async () => {
  await say("/btw long");
  await panel.getByText("Answering…").waitFor();
  // Only one question at a time; the next one stays in the field.
  await say("/btw next");
  await page.getByText("The previous side question has no answer yet.").waitFor();
  assert.equal(await field().inputValue(), "/btw next");
  await field().fill("");
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "detached" });
  assert.equal(await state(), "working");
  // Begins anew.
  await say("/btw again");
  await panel.getByText("after []").waitFor();
  assert.equal(await exchanges().count(), 1);
  await panel.getByRole("button", { name: "Close (Esc)" }).click();
  await panel.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await until("the agent rests", async () => (await state()) === "idle");
});
