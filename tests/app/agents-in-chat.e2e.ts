import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import type { ChatTab } from "../../src/shared/types";
import { startStage, until } from "./harness";

/** One chat, in which an agent with accounts and an own one take turns. */
const stage = await startStage("agents-in-chat", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project } = stage;
const program = `"${process.execPath}" "${join(import.meta.dirname, "fake-acp.mjs")}"`;
const HELPER = "own:7f0d3c0a-52a5-4b0e-9d7c-3f1f6f0f6a01";

const button = (name: string) => page.getByRole("button", { name, exact: true });
const log = () => page.getByRole("log").innerText();
const active = async () => {
  const { tabs, activeTabs } = await stage.call("getState");
  return tabs.find(({ id }) => id === activeTabs[project.id]) as ChatTab;
};
const rests = () => until("the agent rests", async () => (await stage.tabState(await active())) === "idle", 20_000);
async function talk(text: string, answer: string): Promise<void> {
  await page.getByRole("textbox", { name: "Message", exact: true }).fill(text);
  await page.keyboard.press("Enter");
  await until(`the answer to "${text}"`, async () => (await log()).includes(answer));
  await rests();
}
async function switchTo(agent: string, says: RegExp): Promise<void> {
  const list = await stage.chooser();
  await list.getByRole("group", { name: agent }).locator(".chooser__worker > .menu__item").first().click();
  await list.getByText(says).waitFor();
  await stage.shot(`agents-switch-${agent.split(" ")[0].toLowerCase()}`);
  // One that goes on with its own part has nothing to be looked for elsewhere.
  const isNew = says.source.includes("not been");
  const own = list.getByRole("button", { name: /^Open a conversation of/ });
  expect(await own.count()).toBe(isNew ? 1 : 0);
  if (isNew) {
    // The buttons stand one below the other with the same edges, and the text has more room than they.
    const [above, below, text] = await Promise.all(
      [list.getByRole("button", { name: "Switch", exact: true }), own, list.getByText(says)].map((one) =>
        one.boundingBox(),
      ),
    );
    assert(above && below && text);
    expect([below.x, below.width]).toEqual([above.x, above.width]);
    expect(below.y).toBeGreaterThan(above.y + above.height);
    expect(text.x + text.width).toBeLessThan(above.x);
    expect(text.width).toBeGreaterThan(above.width);
  }
  await list.getByRole("button", { name: "Switch", exact: true }).click();
  await list.waitFor({ state: "detached" });
}
/** What was said and who has said it, without the times and the texts of the app. */
const order = async (...texts: string[]) => {
  const all = await log();
  const places = texts.map((text) => all.indexOf(text));
  assert(!places.includes(-1), `${texts[places.indexOf(-1)]} is missing in:\n${all}`);
  expect(places).toEqual(places.toSorted((one, other) => one - other));
};
const WHOLE = ["first question", "From here on: Helper", "second question", "From here on: Claude", "third question"];

it("lets another agent go on in the same chat, and the first one come back", async () => {
  await stage.call("setActiveProject", project.id);
  await stage.call("updateSettings", { ownAgents: [{ id: HELPER, name: "Helper", command: program }] });
  await stage.newSession("Claude Code");
  await talk("first question", "got: first question");
  const { id, sessionId } = await active();
  await switchTo("Helper", /Helper has not been in this chat yet/);
  await until("the other agent", async () => (await active()).provider === HELPER);
  await page.getByText("From here on: Helper").waitFor();
  await talk("second question", "echo (fake/small, low, build): second question");
  assert.equal((await active()).due, undefined);
  // The stand-in repeats what it has got: the history was in it.
  assert((await log()).includes("got: first question"));
  await page.getByText("The agent has got a shortened record of the chat with this message").first().waitFor();
  await stage.shot("agents-two");
  await switchTo("Claude", /Claude goes on with its own part/);
  await until("the first agent", async () => (await active()).provider === "claude");
  expect(await active()).toMatchObject({ id, sessionId });
  await talk("third question", "got: third question");
  await order(...WHOLE);
});

it("is one entry in the list, which opens with all of it", async () => {
  await stage.call("closeTab", (await active()).id);
  const dialog = await stage.sessions("Resume");
  await dialog.locator(".conversation", { hasText: "first question" }).waitFor();
  await until("one entry", async () => (await dialog.locator(".conversation").count()) === 1);
  await stage.shot("agents-list");
  await dialog.locator(".conversation > .menu__item").dblclick();
  await dialog.waitFor({ state: "detached" });
  await until("the chat", async () => (await log()).includes("third question"));
  await order(...WHOLE);
  await rests();
});

it("takes the part of the present agent into a terminal, and all is there again in a chat", async () => {
  const move = button("Continue in a terminal");
  expect(await move.getAttribute("title")).toContain("only the part with Claude");
  await move.click();
  await until("the terminal", async () => (await active()).kind === ("terminal" as string));
  await until("the agent", async () => (await stage.output(await active())).includes("messages="));
  await rests();
  await button("Continue in a chat").click();
  await until("the chat", async () => (await active()).kind === "chat");
  await until("the words", async () => (await log()).includes("third question"));
  await order(...WHOLE);
});

it("deletes all of its conversations, and says so before", async () => {
  await rests();
  await stage.call("closeTab", (await active()).id);
  const dialog = await stage.sessions("Resume");
  await dialog.locator(".conversation", { hasText: "first question" }).click({ button: "right" });
  await page.locator(".menu:popover-open").getByRole("button", { name: "Delete…" }).click();
  await page.getByText("This chat consists of 2 conversations (Helper, Claude)").waitFor();
  await stage.shot("agents-delete");
  await button("Delete for good").click();
  await dialog.getByText("No conversations found.").waitFor();
  expect((await stage.call("getState")).chains).toEqual([]);
  await page.keyboard.press("Escape");
});

it("leads to what the agent has talked about in another chat", async () => {
  await stage.newSession("Claude Code");
  await talk("only with Claude", "got: only with Claude");
  const claude = await active();
  await stage.newSession("Helper");
  await talk("only with Helper", "only with Helper");
  const helper = await active();
  const openOwn = async () => {
    const list = await stage.chooser();
    await list.getByRole("group", { name: "Claude" }).locator(".chooser__worker > .menu__item").first().click();
    await list.getByRole("button", { name: "Open a conversation of Claude", exact: true }).click();
    await list.waitFor({ state: "detached" });
  };
  await openOwn();
  await until("the open tab", async () => (await active()).id === claude.id);
  await stage.call("closeTab", claude.id);
  await stage.call("setActiveTab", project.id, helper.id);
  await openOwn();
  const dialog = page.getByRole("dialog", { name: "Session" });
  await dialog.locator(".conversation", { hasText: "only with Claude" }).waitFor();
  expect(await dialog.locator(".conversation", { hasText: "only with Helper" }).count()).toBe(0);
  await stage.shot("agents-own");
  await page.keyboard.press("Escape");
  // Nothing has changed in the chat the user has come from.
  expect(await active()).toMatchObject({ id: helper.id, provider: HELPER });
  await stage.call("closeTab", helper.id);
});

it("says before a login what the next agent gets, and goes on with it after the login", async () => {
  await stage.call("addAccount", { provider: "claude", env: host.env, name: "fresh" });
  await stage.newSession("Helper");
  await talk("another chat", "echo (fake/small, low, build): another chat");
  const { id } = await active();
  const login = async () => {
    const list = await stage.chooser();
    await list.locator(".chooser__worker", { hasText: "fresh" }).getByRole("button", { name: "Log in" }).click();
    const question = page.getByRole("dialog", { name: "Let Claude go on with this chat after the login?" });
    await question.getByText("Claude has not been in this chat yet").waitFor();
    return question;
  };
  await (await login()).getByRole("button", { name: "Cancel" }).click();
  await page.waitForTimeout(500);
  expect(await active()).toMatchObject({ id, provider: HELPER });
  const { tabs } = await stage.call("getState");
  assert(!tabs.some((tab) => tab.kind === "terminal" && tab.login));
  await (await login()).getByRole("button", { name: "Log in" }).click();
  await until(
    "the chat with the other agent",
    async () => {
      const now = await active();
      return now.id === id && now.provider === "claude";
    },
    20_000,
  );
  await page.getByText("From here on: Claude, fresh").waitFor();
  await rests();
  // The first agent simply goes on: nothing was said to the other one, so there is nothing to ask.
  const list = await stage.chooser();
  await list.getByRole("group", { name: "Helper" }).locator(".chooser__worker > .menu__item").first().click();
  await until("the first agent again", async () => (await active()).provider === HELPER);
  assert.equal((await active()).before, undefined);
  expect(stage.problems).toEqual([]);
});
