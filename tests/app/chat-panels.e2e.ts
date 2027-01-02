import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startStage, until } from "./harness";

const stage = await startStage("chat-panels", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project } = stage;
const { id } = await stage.call("openChat", project.id, {});

const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const log = () => stage.page.getByRole("log").innerText();
const idle = () => until("the agent rests", async () => (await stage.call("getTabStates"))[id] === "idle");
async function say(text: string, answer: string): Promise<void> {
  const count = async () => (await log()).split(answer).length;
  const before = await count();
  await field().fill(text);
  await stage.page.keyboard.press("Enter");
  await until(`"${answer}"`, async () => (await count()) > before);
  await idle();
}
const tasks = () => stage.page.getByRole("region", { name: "Tasks", exact: true });
const line = () => tasks().getByRole("button", { name: /^Tasks/ });
const closeList = () => tasks().getByRole("button", { name: "Close the list of tasks" });
const states = async () => (await tasks().getByRole("listitem").allTextContents()).map((text) => text.trim());

it("shows the tasks of the agent and folds them into a line", async () => {
  await say("tasks", "The first task is done.");
  await tasks().getByText("1 of 3").waitFor();
  assert.deepEqual(await states(), ["Read the code, done", "Write the tests, in progress", "Run everything, to do"]);
  // The steps themselves are no news in the conversation.
  assert.equal(await stage.page.locator(".tool-card, .tool-group").count(), 0);
  await stage.shot("chat-tasks");

  await line().click();
  assert.equal(await tasks().getByRole("listitem").count(), 0);
  expect(await line().innerText()).toMatch(/Tasks\s+1 of 3\s+Writing the tests/);
  await stage.shot("chat-tasks-folded");
  // It stays so when the user comes back to the tab.
  const { id: other } = await stage.call("openChat", project.id, {});
  await tasks().waitFor({ state: "detached" });
  await stage.call("closeTab", other);
  await stage.call("setActiveTab", project.id, id);
  assert.equal(await line().getAttribute("aria-expanded"), "false");
  await line().click();
  assert.equal(await tasks().getByRole("listitem").count(), 3);
});

it("keeps an unfinished list after a restart and lets a finished one go", async () => {
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await tasks().getByText("1 of 3").waitFor();
  await idle();
  await say("finish", "All tasks are done.");
  await tasks().getByText("3 of 3").waitFor();
  await say("something else", "got: something else");
  assert.equal(await tasks().count(), 0);

  // A list may be closed at any time, and comes back when the agent goes on with it.
  await say("tasks", "The first task is done.");
  await closeList().click();
  await tasks().waitFor({ state: "detached" });
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  await until("the history", async () => (await log()).includes("got: something else"));
  await idle();
  assert.equal(await tasks().count(), 0);
  await say("finish", "All tasks are done.");
  await tasks().getByText("3 of 3").waitFor();
  await closeList().click();
  await tasks().waitFor({ state: "detached" });
});

it("gives Claude no tools for tasks when the user does not want them", async () => {
  await stage.call("updateSettings", { agentTasks: false });
  await stage.call("chatRestart", id);
  await say("tasks", "no tools for tasks");
  await stage.call("updateSettings", { agentTasks: true });
});

/** What is marked in the conversation. */
const marked = (name: string) => stage.page.evaluate((name) => [...(CSS.highlights.get(name) ?? [])].map(String), name);
const current = () =>
  stage.page.evaluate(() => {
    const [range] = [...(CSS.highlights.get("found-current") ?? [])] as Range[];
    const view = document.querySelector(".chat__items")?.getBoundingClientRect();
    if (!range || !view) return null;
    const { top, bottom, height } = range.getBoundingClientRect();
    return { text: String(range), seen: height > 0 && top >= view.top && bottom <= view.bottom };
  });

it("finds text in the conversation and scrolls to it", async () => {
  const { page } = stage;
  await say("many", "All is done.");
  for (const word of ["first", "second", "third"]) await say(`the ${word} NEEDLE here`, `the ${word} NEEDLE here\n`);
  await page.keyboard.press("Control+f");
  const search = page.getByRole("searchbox", { name: "Find in the conversation" });
  await search.waitFor();
  await page.keyboard.type("needle here");
  const result = page.locator(".search-bar__result");
  // Each message comes back in the answer, and the search begins with the lowest one in view.
  await until("the last match", async () => (await result.innerText()) === "6 of 6");
  assert.equal((await marked("found")).length, 5);
  assert.deepEqual(await current(), { text: "NEEDLE here", seen: true });
  await stage.shot("chat-search");
  await page.keyboard.press("Enter");
  assert.equal(await result.innerText(), "1 of 6");
  assert.deepEqual(await current(), { text: "NEEDLE here", seen: true });
  await page.keyboard.press("Shift+F3");
  assert.equal(await result.innerText(), "6 of 6");

  // Words in bold and beside them, and nothing at all.
  await search.fill("profile .claude got: tasks");
  assert.equal(await result.innerText(), "Not found");
  await search.fill("PROFILE .claude got: something");
  assert.equal(await result.innerText(), "1 of 1");
  assert.deepEqual(await current(), { text: "profile .claude got: something", seen: true });

  await page.keyboard.press("Escape");
  await search.waitFor({ state: "detached" });
  assert.deepEqual(await marked("found-current"), []);
  assert.equal(await field().evaluate((element) => element === document.activeElement), true);
});

it("opens folded thoughts for a match in them, and Esc closes one thing at a time", async () => {
  const { page } = stage;
  // Otherwise the thoughts are in the line of the folded actions.
  await stage.call("updateSettings", { foldActions: false });
  await field().fill("/status");
  await page.keyboard.press("Enter");
  await page.locator(".info").waitFor();
  await page.keyboard.press("Control+f");
  const thoughts = page.locator("details.thinking").first();
  assert.equal(await thoughts.getAttribute("open"), null);
  await page.keyboard.type("value is old");
  await until("the thoughts", async () => (await thoughts.getAttribute("open")) !== null);
  assert.deepEqual(await current(), { text: "value is old", seen: true });
  await page.keyboard.press("Escape");
  await page.locator(".search-bar").waitFor({ state: "detached" });
  assert.equal(await page.locator(".info").count(), 1);
  await page.keyboard.press("Escape");
  await page.locator(".info").waitFor({ state: "detached" });
});

it("goes on with the search from the message field, and Esc does not stop the agent there", async () => {
  const { page } = stage;
  await page.keyboard.press("Control+f");
  await page.keyboard.type("needle");
  const result = page.locator(".search-bar__result");
  await until("the matches", async () => (await result.innerText()).endsWith(" of 6"));
  const place = Number.parseInt(await result.innerText(), 10);
  await field().fill("slow");
  await page.keyboard.press("Enter");
  const state = async () => (await stage.call("getTabStates"))[id];
  await until("the agent works", async () => (await state()) === "working");
  await page.keyboard.press("F3");
  assert.equal(await result.innerText(), `${(place % 6) + 1} of 6`);
  await page.keyboard.press("Escape");
  await page.locator(".search-bar").waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  assert.equal(await state(), "working");
  await page.keyboard.press("Escape");
  await idle();
});

it("stays at the end when the message field grows, but only if the user is there", async () => {
  const { page } = stage;
  const fromEnd = () =>
    page
      .getByRole("log")
      .evaluate(({ scrollHeight, scrollTop, clientHeight }) => Math.round(scrollHeight - scrollTop - clientHeight));
  const grow = async (text: string) => {
    const height = () => page.getByRole("log").evaluate((element) => element.clientHeight);
    const before = await height();
    await field().fill(text);
    await until("another height", async () => (await height()) !== before);
    await page.waitForTimeout(100);
  };
  await page.getByRole("log").evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await grow("1\n2\n3\n4\n5");
  expect(await fromEnd()).toBeLessThan(5);
  await grow("");
  // Something grows under the eyes of the user, which is no scrolling.
  await page.getByRole("log").evaluate((element) => {
    const added = document.createElement("div");
    added.id = "added";
    added.style.blockSize = "300px";
    element.append(added);
  });
  await grow("1\n2\n3\n4\n5");
  expect(await fromEnd()).toBeGreaterThan(290);
  await page.evaluate(() => document.querySelector("#added")?.remove());
  await field().fill("");
});

it("closes the search before the panel of /status, whichever was opened first", async () => {
  const { page } = stage;
  const info = page.locator(".info");
  const search = page.locator(".search-bar");
  const openInfo = async () => {
    await field().fill("/status");
    await page.keyboard.press("Enter");
    await info.waitFor();
  };
  const openSearch = async () => {
    await page.keyboard.press("Control+f");
    await page.keyboard.type("needle");
    await until("the matches", async () => (await page.locator(".search-bar__result").innerText()).endsWith(" of 6"));
  };
  for (const [first, second] of [
    [openInfo, openSearch],
    [openSearch, openInfo],
  ]) {
    await first();
    await second();
    await field().click();
    await page.keyboard.press("Escape");
    await search.waitFor({ state: "detached" });
    assert.equal(await info.count(), 1);
    await page.keyboard.press("Escape");
    await info.waitFor({ state: "detached" });
  }
});

/** Between the middle of the sign of work and that of the line of the last action. */
const apart = () =>
  stage.page.evaluate(() => {
    const place = document.querySelector(".working-here");
    const line = [...(place?.previousElementSibling?.querySelectorAll(".tool-card__line") ?? [])].at(-1);
    const [sign, action] = [place?.firstElementChild, line].map((element) => {
      const box = element?.getBoundingClientRect();
      return box ? box.top + box.height / 2 : Number.NaN;
    });
    return Math.abs(sign - action);
  });

it("shows the sign of work beside what the agent does now, and not beside the message any more", async () => {
  const { page } = stage;
  await stage.call("updateSettings", { chatWork: "loader" });
  await field().fill("many");
  await page.keyboard.press("Enter");
  const here = page.locator(".working-here > .working");
  await here.waitFor();
  assert.equal(await page.locator(".working").count(), 1);
  const last = page.locator(".chat__items > :has(+ .working-here)");
  const [sign, block] = await page.evaluate(() => {
    const place = document.querySelector(".working-here");
    const boxes = [place?.firstElementChild, place?.previousElementSibling].map((one) => one?.getBoundingClientRect());
    return boxes.map((box) => ({ left: box?.left ?? 0, right: box?.right ?? 0, bottom: box?.bottom ?? 0 }));
  });
  expect(sign.right).toBeLessThan(block.left);
  expect(sign.left).toBeGreaterThan(0);
  expect(Math.abs(block.bottom - sign.bottom)).toBeLessThan(8);
  // The group of actions comes after the first words, and the sign goes with it.
  await until("the actions", async () => /tool-group/.test((await last.getAttribute("class")) ?? ""));
  // It stands in the middle of the line of the action, which has a frame around it, also if the action is opened.
  expect(await apart()).toBeLessThan(2);
  await last.locator(".tool-card__line").last().click();
  await page.locator(".tool-group:has(+ .working-here) .tool-card[open]").waitFor({ timeout: 3000 });
  expect(await apart()).toBeLessThan(2);
  await stage.shot("chat-working-answer");
  await idle();
  await page.locator(".working").waitFor({ state: "detached" });
});

it("keeps the sign at the line of an action the user has allowed, and at that of a plan", async () => {
  const { page } = stage;
  await field().fill("patient");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  const before = page.locator(".chat__items > :has(+ .working-here)");
  await before.locator(".ask-result--allowed").waitFor();
  expect(await apart()).toBeLessThan(2);
  await page.locator(".tool-card:has(+ .working-here)").waitFor();
  expect(await apart()).toBeLessThan(2);
  await idle();
});

it("scrolls to a match inside a long output and a long line", async () => {
  const { page } = stage;
  await say("long", "marble");
  const card = page.locator(".tool-card", { hasText: "npm test" });
  await card.locator("summary").click();
  // The search does not go to something that appears after it.
  await card.getByText("the pebble").waitFor();
  await page.keyboard.press("Control+f");
  const search = page.getByRole("searchbox", { name: "Find in the conversation" });
  const isSeen = () =>
    page.evaluate(() => {
      const [range] = [...(CSS.highlights.get("found-current") ?? [])] as Range[];
      const place = range?.getBoundingClientRect();
      const boxes = [".chat__items", "pre"].map((name) =>
        range?.startContainer.parentElement?.closest(name)?.getBoundingClientRect(),
      );
      return boxes.every(
        (box) =>
          box &&
          place.top >= box.top &&
          place.bottom <= box.bottom &&
          place.left >= box.left &&
          place.right <= box.right,
      );
    });
  for (const word of ["the pebble", "marble"]) {
    await search.fill(word);
    await until(`"${word}"`, async () => (await page.locator(".search-bar__result").innerText()) === "1 of 1");
    await until(`"${word}" in view`, isSeen);
  }
  await page.keyboard.press("Escape");
});
