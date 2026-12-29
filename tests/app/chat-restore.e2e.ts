import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeProjectKey } from "../../src/main/env/paths";
import type { ChatTab } from "../../src/shared/types";
import { AGENT, running, startStage, until } from "./harness";

const stage = await startStage("chat-restore", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project } = stage;
const { id } = await stage.call("openChat", project.id, {});

const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const log = () => stage.page.getByRole("log").innerText();
const button = (name: string) => stage.page.getByRole("button", { name, exact: true });
const chat = async () => (await stage.call("getState")).tabs.find((tab) => tab.id === id) as ChatTab;
const state = async () => (await stage.call("getTabStates"))[id];
async function say(text: string): Promise<void> {
  await field().fill(text);
  await stage.page.keyboard.press("Enter");
}

it("goes on with the conversation after a failure and gives back what was not sent", async () => {
  await say("hello there");
  await until("the answer", async () => (await log()).includes("got: hello there"));
  await until("the agent rests", async () => (await state()) === "idle");
  await say("slow");
  await until("the agent works", async () => (await state()) === "working");
  await say("still in the queue");
  await stage.page.getByText("queued").waitFor();
  await field().fill("not sent yet");
  await until("the draft is saved", async () => (await chat()).draft === "not sent yet");
  // The state is written a moment after its change.
  await stage.page.waitForTimeout(800);
  const { sessionId } = await chat();
  await stage.kill();
  await stage.start();

  await until("the history", async () => (await log()).includes("got: hello there"));
  assert.equal(await field().inputValue(), "still in the queue\n\nnot sent yet");
  assert.equal((await chat()).sessionId, sessionId);
  await until("the agent waits for a message", async () => (await state()) === "idle");
  expect(await log()).not.toContain("got: still");
  assert.equal(running(AGENT, String(sessionId)), 1);
  await stage.shot("chat-restored");
  await field().press("Enter");
  await until("the next answer", async () => (await log()).includes("got: still in the queue"));
  await until("the draft is gone", async () => (await chat()).draft === undefined);
});

it("keeps what was typed at the last moment before an ordinary end", async () => {
  await until("the agent rests", async () => (await state()) === "idle");
  await field().fill("the last words");
  // The page is busy at this moment, as on a slow computer.
  await stage.page.evaluate(() => {
    setTimeout(() => {
      const end = Date.now() + 600;
      while (Date.now() < end);
    });
  });
  await stage.app.close();
  await stage.start();
  await field().waitFor();
  assert.equal(await field().inputValue(), "the last words");
});

it("keeps the draft while the conversation is in a terminal", async () => {
  await until("the agent rests", async () => (await state()) === "idle");
  await field().pressSequentially(", and more");
  await button("Continue in a terminal").click();
  await button("Continue in a chat").waitFor();
  const terminal = await until("the terminal", async () => {
    const { tabs } = await stage.call("getState");
    return tabs.find((tab) => tab.kind === "terminal");
  });
  await until("the agent in it", async () => (await stage.output(terminal)).includes("messages="));
  await until("the agent rests", async () => (await stage.tabState(terminal)) === "idle");
  await button("Continue in a chat").click();
  await field().waitFor();
  assert.equal(await field().inputValue(), "the last words, and more");
  await field().fill("");
});

it("copies the text selected in the conversation", async () => {
  // The clipboard of the user stays as it is.
  await stage.app.evaluate(({ clipboard }) => {
    clipboard.writeText = async (text: string) => {
      (globalThis as { copied?: string }).copied = text;
    };
  });
  const copied = () => stage.app.evaluate(() => (globalThis as { copied?: string }).copied);
  const { page } = stage;
  const words = page.locator(".question__text", { hasText: "hello there" });
  await words.click();
  await page.waitForTimeout(200);
  assert.equal(await copied(), undefined, "a click selects nothing");
  const box = await words.boundingBox();
  assert(box);
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 5, box.y + box.height / 2, { steps: 5 });
  assert.equal(await copied(), undefined, "the button is still pressed");
  await page.mouse.up();
  await page.locator(".notice--shown").getByText("Copied").waitFor();
  assert.equal(await copied(), "hello there");
  // The notice stands above the status bar.
  await stage.shot("notice");
  const [notice, bar] = await Promise.all([".notice", ".status-bar"].map((name) => page.locator(name).boundingBox()));
  assert(notice && bar);
  expect(notice.y + notice.height).toBeLessThanOrEqual(bar.y);
  // From this question over the whole answer into the next question: the labels of the buttons stay out.
  const next = await page.locator(".question__text").nth(1).boundingBox();
  assert(next);
  // A press on selected text would drag it away.
  await page.mouse.click(box.x - 100, box.y + box.height / 2);
  await page.waitForTimeout(100);
  await page.mouse.move(box.x + 1, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(next.x + next.width + 5, next.y + next.height / 2, { steps: 5 });
  await page.mouse.up();
  const both = await until("the longer text", async () => {
    const text = await copied();
    return text?.includes("got: hello there") ? text : undefined;
  });
  assert(both.includes("hello there\n") && !both.includes("Copy"), both);
  // A press on a button does not copy the old selection again.
  await stage.app.evaluate(() => Object.assign(globalThis, { copied: "something else" }));
  await page.locator(".chat__items summary, .chat__items button").first().hover();
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await copied()).not.toBe("hello there");
});

it("says in the chat itself why a conversation cannot be read, and offers other ways", async () => {
  const sessionId = randomUUID();
  const file = join(stage.home, ".claude", "projects", claudeProjectKey(stage.folder), `${sessionId}.jsonl`);
  mkdirSync(file);
  await stage.call("openChat", project.id, { sessionId });
  await stage.page.getByText("The conversation did not open.").waitFor();
  await stage.page.getByText(/^Its file could not be read\. Details: ./).waitFor();
  await stage.shot("chat-unreadable");
  assert.equal(await stage.page.locator(".toast").count(), 0);
  await button("Choose another conversation…").click();
  await stage.page.getByRole("dialog").waitFor();
  await button("Close").click();
  rmdirSync(file);
  await button("Try again").click();
  await field().waitFor();
  assert.deepEqual(stage.problems, []);
});
