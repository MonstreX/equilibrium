import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { accountOfTab, accountsOf } from "../../src/shared/accounts";
import type { Tab } from "../../src/shared/types";
import { AGENT, CMD, inLinux, PNG, running, startStage, until } from "./harness";

const stage = await startStage("chat", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { page, project } = stage;
writeFileSync(join(stage.folder, "read me.md"), "text");

const field = () => page.getByRole("textbox", { name: "Message", exact: true });
async function say(text: string): Promise<void> {
  await field().fill(text);
  await page.keyboard.press("Enter");
}
const log = () => page.getByRole("log").innerText();
const button = (name: string) => page.getByRole("button", { name, exact: true });
const chatTab = async () => {
  const { tabs, activeTabs } = await stage.call("getState");
  return tabs.find(({ id }) => id === activeTabs[project.id]) as Tab;
};
const idle = () => until("the agent rests", async () => (await stage.tabState(await chatTab())) === "idle");

it("talks to an agent in Linux, never to the user's own one", async () => {
  const { id } = await stage.call("openChat", stage.linuxProject.id, {});
  await say("where");
  // The home folder is the one of the test.
  const place = `linux ${stage.linuxFolder} ${stage.linuxHome}/.claude`;
  await until("the answer", async () => (await log()).includes(place));
  await until("the agent rests", async () => (await stage.call("getTabStates"))[id] === "idle");
  await stage.call("chatRestart", id);
  await say("once more");
  await until("the next answer", async () => (await log()).includes("got: once more"));
  const { sessions } = await stage.call("listSessions", { projectId: stage.linuxProject.id }, "claude");
  assert.equal(sessions[0].title, "where");
  const [{ sessionId }] = sessions;
  await stage.call("closeTab", id);
  // The brackets keep the pattern from finding itself.
  await until(
    "the agent ends",
    async () => inLinux(`pgrep -f "[${sessionId[0]}]${sessionId.slice(1)}" || echo none`) === "none",
  );
  await stage.call("setActiveProject", project.id);
});

it("shows the answer with its code and names the tab by the first message", async () => {
  await stage.newSession("Claude Code");
  await say("hello there");
  await until("the answer", async () => (await log()).includes("profile .claude got: hello there"));
  await page.locator(".code__text span[style*=color]").first().waitFor();
  await until("the title", async () => (await chatTab()).title === "hello there");
  await page.locator(".composer .usage__part--context", { hasText: "12%" }).waitFor();
  // The button to copy an answer stands beside it and takes no height.
  const answer = await page.locator(".answer").last().boundingBox();
  const words = await page.locator(".answer .markdown").last().boundingBox();
  const copy = await page.locator(".answer__side .copy-button").last().boundingBox();
  assert(answer && words && copy);
  expect(answer.height).toBeCloseTo(words.height, 0);
  expect(copy.x).toBeGreaterThanOrEqual(words.x + words.width);
  // So does the one of the user's message, in the same column. Both come with the pointer, and with them the day and the time.
  const question = page.locator(".question").last();
  const time = question.locator(".said");
  const buttons = page.locator(".answer__tools > .copy-button");
  const seen = () => buttons.evaluateAll((all) => all.map((one) => getComputedStyle(one).opacity).join(" "));
  await page.getByRole("textbox", { name: "Message", exact: true }).hover();
  await time.waitFor({ state: "hidden" });
  expect(await seen()).toBe("0 0");
  await question.hover();
  await time.waitFor({ state: "visible" });
  expect(await seen()).toBe("1 0");
  const own = await question.getByRole("button", { name: "Copy", exact: true }).boundingBox();
  const [bubble, said] = [await question.boundingBox(), await time.boundingBox()];
  assert(own && bubble && said);
  expect(own.x).toBeGreaterThanOrEqual(bubble.x + bubble.width);
  expect(own.x + own.width / 2).toBeCloseTo(copy.x + copy.width / 2, 0);
  // In one line above the button, as there is no room beside it.
  expect(said.width).toBeGreaterThan(3 * said.height);
  expect(said.y + said.height).toBeLessThanOrEqual(own.y + 1);
  expect(said.y + said.height).toBeLessThanOrEqual(bubble.y + 1);
  expect(said.x + said.width).toBeLessThanOrEqual(own.x + own.width + 1);
  await stage.shot("chat-question-copy");
  // The clipboard belongs to the user of this computer.
  await stage.app.evaluate(({ clipboard }) => {
    clipboard.writeText = async (text) => void Object.assign(globalThis, { copied: text });
  });
  await question.getByRole("button", { name: "Copy", exact: true }).click();
  const copied = () => stage.app.evaluate(() => (globalThis as { copied?: string }).copied);
  await until("the copy", async () => (await copied()) === "hello there");
  // The keys reach what the pointer does.
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.click();
  expect(await seen()).toBe("0 0");
  for (let step = 0; step < 20 && (await seen()) !== "0 1"; step++) await page.keyboard.press("Shift+Tab");
  expect(await seen()).toBe("0 1");
  expect(await page.locator(".answer .said").last().isVisible()).toBe(true);
  await field.click();
  await stage.call("updateSettings", { usageInProjects: true, usageInTabs: true });
  await page.locator(".project .usage__part--context", { hasText: "12%" }).waitFor();
  await idle();
});

it("shows limits and context only where the user wants them", async () => {
  const places = [
    { name: "In the list of projects", bars: page.locator(".project--active .usage__part--context") },
    { name: "In tabs", bars: page.locator(".tab-bar__tab--active .usage__part--context") },
    { name: "Below the input field of a chat", bars: page.locator(".composer .usage__part--context") },
  ];
  const open = async () => {
    await button("Settings").click();
    await button("Agents and accounts").click();
  };
  const turn = async (name: string) => {
    await open();
    await page.getByRole("dialog").getByRole("checkbox", { name }).click();
    await page.keyboard.press("Escape");
  };
  const shown = () => Promise.all(places.map(({ bars }) => bars.count()));
  expect(await shown()).toEqual([1, 1, 1]);
  for (const [index, { name }] of places.entries()) {
    await turn(name);
    await until("only these bars are gone", async () =>
      (await shown()).every((count, i) => count === (i === index ? 0 : 1)),
    );
    // The card still says which agent it is: without its bars at the corner of the icon.
    expect(await page.locator(".project--active .provider-icon--claude").count()).toBe(1);
    expect(await page.locator(".project--active .agent-sign").count()).toBe(index === 0 ? 1 : 0);
    await turn(name);
    await until("the bars are back", async () => (await shown()).every((count) => count === 1));
  }
  await open();
  await stage.shot("settings-usage");
  await page.keyboard.press("Escape");
});

it("acts only after a permission", async () => {
  const made = join(stage.folder, "made.txt");
  await say("write");
  await button("Allow").waitFor();
  assert.equal(await stage.tabState(await chatTab()), "attention");
  assert.equal(existsSync(made), false);
  await stage.shot("chat-permission");
  // What is urgent takes the place of the sign of the agent.
  const icon = page.locator(".tab-bar__tab--active .tab-icon");
  assert.equal(await icon.innerText(), "?");
  assert.equal(await icon.locator("svg").count(), 0);
  // The sign of the project tells it too, also while the user looks at something else.
  const mark = page.getByRole("img", { name: "Agents waiting for an answer: 1" });
  await mark.waitFor();
  await stage.call("setActiveProject", stage.linuxProject.id);
  await page.locator(`.project[data-sort-id="${project.id}"] .project-sign--attention`).waitFor();
  assert.equal(await mark.count(), 1);
  await stage.shot("waiting");
  await stage.call("setActiveProject", project.id);
  await page.getByRole("textbox", { name: "Comment on the refusal" }).fill("not here");
  await button("Deny").click();
  await until("the comment reaches the agent", async () => /not here/.test(await log()));
  await mark.waitFor({ state: "detached" });
  assert.equal(existsSync(made), false);
  await idle();

  await say("write");
  await button("Allow").click();
  await until("the file", async () => existsSync(made));
  await idle();
});

it("answers a question of the agent", async () => {
  await say("ask");
  await page.getByRole("radio", { name: "Blue" }).check();
  await button("Answer").click();
  await until("the choice", async () => (await log()).includes('"Which colour?"="Blue"'));
  await idle();
});

it("keeps a message in the queue and stops an answer", async () => {
  await say("slow");
  await until("the agent works", async () => (await stage.tabState(await chatTab())) === "working");
  await say("after that");
  await page.getByText("queued").waitFor();
  // The sign of work stands at the left of the message it is about, and not at the one that waits.
  const works = page.locator(".chat__items > .question:nth-last-child(2):not(.question--queued)");
  await works.locator(".working").waitFor();
  assert.equal(await page.locator(".working").count(), 1);
  const [sign, bubble] = [await works.locator(".working").boundingBox(), await works.boundingBox()];
  assert(sign && bubble);
  expect(sign.x + sign.width).toBeLessThan(bubble.x);
  // Three cubes of three points, two gaps of one, and the plate around them.
  expect(sign.width).toBe(19);
  const copy = await works.getByRole("button", { name: "Copy", exact: true }).boundingBox();
  expect(copy?.x).toBeGreaterThanOrEqual(bubble.x + bubble.width);
  expect(Math.abs(sign.y + sign.height / 2 - bubble.y - bubble.height / 2)).toBeLessThan(2);
  const bar = page.getByRole("region", { name: "Status bar" });
  await page
    .getByRole("banner")
    .getByTitle(/^Agents at work in all projects: 1/)
    .waitFor();
  await bar
    .getByTitle("Time of the current work")
    .filter({ hasText: /^0:0[1-9]$/ })
    .waitFor();
  await stage.shot("chat-working");
  await button("Stop").click();
  await until("the next message", async () => (await log()).includes("got: after that"));
  expect(await log()).toMatch(/Stopped[\s\S]*after that/);
  const stopped = page.getByRole("log").getByText("Stopped.");
  // Among the messages, and not hidden by a style with the same name.
  assert.deepEqual(
    await stopped.evaluate((element) => [getComputedStyle(element).opacity, getComputedStyle(element).position]),
    ["1", "static"],
  );
  assert.equal(await page.getByText("queued").count(), 0);
  await idle();
  await page.locator(".working").waitFor({ state: "detached" });
});

it("shows /usage and /status in a panel until Esc and says nothing to the agent", async () => {
  const before = await log();
  const panel = (name: string) => page.getByRole("region", { name, exact: true });
  await say("/usage");
  const usage = panel("Usage");
  await usage.locator(".meter", { hasText: /Five hours\s*41%\s*resets/ }).waitFor();
  await usage.locator(".meter", { hasText: /Week · Fable\s*97%/ }).waitFor();
  await usage.locator(".meter", { hasText: /Context\s*12%/ }).waitFor();
  await usage.getByRole("row", { name: /^fake-model 1.5K 700 25K 900 \$1.25$/ }).waitFor();
  await page.waitForTimeout(200);
  await stage.shot("chat-usage");
  // The small bars got the same fresh numbers.
  await page.locator(".composer__bar .usage__part--week", { hasText: "83%" }).waitFor();
  await page.keyboard.press("Escape");
  await usage.waitFor({ state: "detached" });

  await say("/status");
  const status = panel("Status");
  await status.getByText("me@test.example").waitFor();
  await status.getByText("mail needs a login").waitFor();
  await status.getByText("Claude 9.9.9", { exact: true }).waitFor();
  await status.getByText(stage.folder, { exact: true }).waitFor();
  await stage.shot("chat-status");
  // Esc in a menu or a dialog is only for them.
  await button("New tab").click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await button("Usage").click();
  await usage.waitFor();
  // The focus has gone to the page, and Esc still closes the panel.
  await page.keyboard.press("Escape");
  await usage.waitFor({ state: "detached" });
  assert.equal(await log(), before);
  assert.equal(await field().inputValue(), "");
});

it("closes the panel with Esc before it stops an answer", async () => {
  await say("slow");
  await until("the agent works", async () => (await stage.tabState(await chatTab())) === "working");
  await say("/usage");
  await page.locator(".info .meter").first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".info").waitFor({ state: "detached" });
  assert.equal(await stage.tabState(await chatTab()), "working");
  await page.keyboard.press("Escape");
  await idle();
});

it("offers files and commands and takes a picture", async () => {
  await field().pressSequentially("/rev");
  await page.getByText("Look at the changes").waitFor();
  await page.keyboard.press("Enter");
  assert.equal(await field().inputValue(), "/review ");
  await field().pressSequentially("@read");
  await page.locator(".composer__choices").getByText("read me.md").waitFor();
  // As long as the list belongs to the letters before, the key chooses nothing.
  await until("the chosen file", async () => {
    await page.keyboard.press("Tab");
    return (await field().inputValue()) === '/review @"read me.md" ';
  });
  await field().evaluate((element, base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], "a.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, PNG);
  await page.getByRole("img", { name: "Attachment" }).waitFor();
  await page.keyboard.press("Enter");
  await until("the picture", async () => (await log()).includes('got: [image] /review @"read me.md"'));
  await idle();
});

it("changes the model and the permissions", async () => {
  await stage.choose("Effort", "high");
  const list = await stage.chooser();
  await list.getByRole("group", { name: "Model" }).getByRole("button", { name: "Small fake" }).click();
  // This model has no levels, and the list stays open for a choice of them.
  await list.getByRole("group", { name: "Effort" }).waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await page.getByRole("combobox", { name: "Permissions" }).selectOption("Plan");
  await until("the choice is saved", async () => {
    const tab = await chatTab();
    return tab.kind === "chat" && tab.model === "small" && tab.permissionMode === "plan";
  });
});

it("goes on under another account after the limit", async () => {
  await say("limit");
  await page.getByText("Limit reached, resets").waitFor();
  await page.locator(".project .usage__percent--full", { hasText: "100%" }).waitFor();
  await idle();
  await stage.shot("chat-limit");
  // The number of a full limit stays in one line, and inside of its room.
  const full = page.locator(".usage__percent--full", { hasText: "100%" });
  const fits = await full.evaluateAll((numbers) =>
    numbers.map((one) => one.scrollWidth <= one.clientWidth && one.getBoundingClientRect().height < 20),
  );
  expect(fits.length).toBeGreaterThan(0);
  expect(fits).not.toContain(false);
  // The button also tells what is left of the limits.
  await page.getByRole("button", { name: /^Continue as “acc2”.*12%/ }).click();
  await page.locator('.project .usage[title^="Account: acc2"]').waitFor();
  const note = page.getByRole("log").locator(".remark--account");
  await note.getByText(/^Account switched from “.+” to “acc2”, \d.*\. The session is the same\.$/).waitFor();
  const { projects } = await stage.call("getState");
  // Only this chat has moved.
  assert.equal(projects.find(({ id }) => id === project.id)?.accounts.claude, undefined);
  await until("the agent starts again", async () => (await stage.tabState(await chatTab())) === "idle");
  const goOn = page.getByRole("region", { name: "The limit has stopped the work. Go on with it?" });
  await goOn.waitFor();
  await stage.shot("chat-go-on");
  await goOn.getByRole("button", { name: "Go on", exact: true }).click();
  await until("the work goes on", async () =>
    (await log()).includes("profile .claude-acc2 got: Go on from where you were stopped."),
  );
  expect(await goOn.count()).toBe(0);
  await idle();
  await say("who are you");
  await until("the other account", async () => (await log()).includes("profile .claude-acc2 got: who are you"));
  await idle();
  await stage.shot("chat-account");
});

it("moves the conversation to the terminal and back", async () => {
  const before = await chatTab();
  assert(before.kind === "chat");
  await button("Continue in a terminal").click();
  const terminal = await until("the terminal", async () => {
    const tab = await chatTab();
    return tab.kind === "terminal" ? tab : undefined;
  });
  await until("the same conversation", async () => /messages=[1-9]/.test(await stage.output(terminal)));
  expect(terminal.agent?.sessionId).toBe(before.sessionId);
  await until("the agent rests", async () => (await stage.tabState(terminal)) === "idle");
  await stage.showTab(terminal);
  await stage.type("typed in the terminal");
  await until("the answer", async () => (await stage.output(terminal)).includes("got typed"));

  await button("Continue in a chat").click();
  await until("the history", async () => (await log()).includes("typed in the terminal"));
  expect(await log()).toContain("hello there");
  assert.equal(running(AGENT, String(before.sessionId)), 1);
});

it("moves only once, and takes the options and a message sent meanwhile along", async () => {
  const { id } = await chatTab();
  const [first, second] = await Promise.all([
    stage.call("chatToTerminal", id),
    stage.call("chatToTerminal", id),
    stage.call("chatSend", id, { text: "sent too late", images: [] }),
  ]);
  assert.equal(first.id, second.id);
  assert(first.kind === "terminal");
  expect(first.agent).toMatchObject({ draft: "sent too late", options: { model: "small", permissionMode: "plan" } });
  await until("the same conversation", async () => /messages=[1-9]/.test(await stage.output(first)));
  await stage.call("terminalToChat", first.id);
  await until("the text", async () => (await field().inputValue()) === "sent too late");
  expect(await chatTab()).toMatchObject({ kind: "chat", model: "small", permissionMode: "plan" });
  await field().fill("");
  await idle();
});

it("gives a message sent during a restart to the new agent", async () => {
  const { id } = await chatTab();
  await Promise.all([
    stage.call("chatRestart", id),
    stage.call("chatSend", id, { text: "during the restart", images: [] }),
  ]);
  await until("the answer", async () => (await log()).includes("got: during the restart"));
  const tab = await chatTab();
  assert(tab.kind === "chat");
  assert.equal(running(AGENT, String(tab.sessionId)), 1);
  await idle();
});

it("follows a conversation changed inside the terminal", async () => {
  await button("Continue in a terminal").click();
  const terminal = await until("the terminal", async () => {
    const tab = await chatTab();
    return tab.kind === "terminal" ? tab : undefined;
  });
  const old = terminal.agent?.sessionId;
  await until("the agent starts", async () => (await stage.output(terminal)).includes("messages="));
  await stage.showTab(terminal);
  // The app looks for the process of the agent twice a second.
  await page.waitForTimeout(700);
  await stage.type("/clear");
  await stage.type("a new talk");
  await until("the answer", async () => (await stage.output(terminal)).includes("got a new talk"));
  await button("Continue in a chat").click();
  await until("the new conversation", async () => (await log()).includes("a new talk"));
  expect(await log()).not.toContain("hello there");
  const chat = await chatTab();
  assert(chat.kind === "chat" && chat.sessionId !== old);
});

it("opens a past conversation only once", async () => {
  await stage.sessions("Resume");
  await page.getByRole("dialog").getByLabel("Agent", { exact: true }).waitFor();
  await page.getByRole("searchbox").fill("hello");
  await page.getByRole("button", { name: /^hello there/ }).click();
  await button("Go on").click();
  await until("the past conversation", async () => (await log()).includes("typed in the terminal"));
  const { tabs } = await stage.call("getState");
  await stage.sessions("Resume");
  await page.getByRole("button", { name: /^hello there/ }).click();
  await button("Show the tab").click();
  await page.waitForTimeout(300);
  assert.equal((await stage.call("getState")).tabs.length, tabs.length);
});

it("opens a past conversation with /resume in the place of an unused chat", async () => {
  const past = await chatTab();
  await stage.call("closeTab", past.id);
  await stage.newSession("Claude Code");
  await page.getByText("Continue a past conversation…").waitFor();
  const { tabs } = await stage.call("getState");
  const unused = await chatTab();
  // Not the last one in the bar.
  const last = await stage.call("openTerminal", stage.project.id, { shell: CMD });
  // The window follows a moment later, and a chat that is left closes its panel.
  const shownTab = page.locator(".tab-bar__tab--active");
  await shownTab.filter({ hasText: last.title }).waitFor();
  await stage.call("setActiveTab", stage.project.id, unused.id);
  await shownTab.filter({ hasText: unused.title }).waitFor();
  await say("/status");
  // Nothing has been chosen or said in this chat yet, and still it names what is in force.
  await page.locator(".info__line", { hasText: /^Model\s*Fake 7.1$/ }).waitFor();
  await page.locator(".info__line", { hasText: /^Effort\s*medium$/ }).waitFor();
  await page.locator(".info__line", { hasText: /^Permissions\s*Ask permissions$/ }).waitFor();
  const permissions = page.getByRole("combobox", { name: "Permissions", exact: true });
  const mode = await permissions.evaluate((list) => (list as HTMLSelectElement).selectedOptions[0].text);
  assert.equal(mode, "Ask permissions");
  // The button names all that is in force without a click.
  await button("Agent, account and model: Claude, Main, Fake 7.1, medium").waitFor();
  const list = await stage.chooser();
  const chosen = (name: string) => list.getByRole("group", { name, exact: true }).locator("[aria-current]").innerText();
  // The star marks what the agent takes without a choice.
  await until("the marks", async () => (await chosen("Effort")).trim() === "medium★");
  assert.equal((await chosen("Model")).trim(), "Fake 7.1★");
  assert.equal(await list.getByText("★").count(), 2);
  // It is yellow, and well apart from the word.
  const star = list.getByRole("group", { name: "Effort" }).locator(".composer__default");
  const colours = await star.evaluate((element) =>
    [element, element.parentElement as Element].map((one) => getComputedStyle(one).color),
  );
  assert.notEqual(colours[0], colours[1]);
  expect(
    await star.evaluate((element) => Number.parseFloat(getComputedStyle(element).marginInlineStart)),
  ).toBeGreaterThan(5);
  await stage.shot("chat-efforts");
  // Esc closes the list and leaves the panel over it.
  await page.keyboard.press("Escape");
  await until("the closed list", async () => (await page.locator(".chooser:popover-open").count()) === 0);
  assert.equal(await page.locator(".info").count(), 1);
  await stage.shot("chat-names");
  await say("/resume hello");
  await page.getByRole("dialog").waitFor();
  expect(await page.getByRole("searchbox").inputValue()).toBe("hello");
  // A conversation of another agent could not go on in this chat.
  expect(await page.getByRole("dialog").getByLabel("Agent", { exact: true }).count()).toBe(0);
  // Nor is it the place for a new one, or for a terminal.
  expect(await page.getByRole("dialog").getByRole("radio").count()).toBe(0);
  expect(await page.getByRole("dialog").getByRole("button", { name: "New", exact: true }).count()).toBe(0);
  await stage.shot("resume");
  // The best one is chosen already, and the search has the focus.
  await page.keyboard.press("Enter");
  await until("the past conversation", async () => (await log()).includes("typed in the terminal"));
  const shown = await chatTab();
  await stage.call("closeTab", last.id);
  const now = (await stage.call("getState")).tabs;
  expect(now.map(({ id }) => id)).not.toContain(unused.id);
  expect(now.findIndex(({ id }) => id === shown.id)).toBe(tabs.findIndex(({ id }) => id === unused.id));
});

it("changes the conversation of the tab with /resume as a terminal does", async () => {
  const all = async () => (await stage.call("getState")).tabs.map(({ id }) => id);
  const pick = async (title: RegExp) => {
    await page.getByRole("dialog").waitFor();
    await page.getByRole("button", { name: title }).dblclick();
  };
  const first = await chatTab();
  const second = await stage.call("openChat", project.id, {});
  await say("second talk");
  await until("the answer", async () => (await log()).includes("got: second talk"));
  await idle();

  // The conversation is open in another tab, which is shown; this one stays.
  await say("/resume hello");
  await pick(/^hello there/);
  await until("the other tab", async () => (await chatTab()).id === first.id);
  expect(await all()).toContain(second.id);
  await stage.call("closeTab", first.id);
  await stage.call("setActiveTab", project.id, second.id);

  const before = await all();
  await say("/resume hello");
  await pick(/^hello there/);
  await until("the past conversation", async () => (await log()).includes("typed in the terminal"));
  const now = await all();
  expect(now).toHaveLength(before.length);
  expect(now).not.toContain(second.id);
  expect(now.indexOf((await chatTab()).id)).toBe(before.indexOf(second.id));

  // And back: nothing of the conversation before is lost.
  await idle();
  await say("/resume second");
  await pick(/^second talk/);
  await until("the conversation before", async () => (await log()).includes("got: second talk"));
  expect(await all()).toHaveLength(before.length);

  // What has been typed but not sent goes along.
  await stage.call("openChat", project.id, {});
  await field().fill("not sent yet");
  await button("Continue a past conversation…").click();
  await pick(/^hello there/);
  await until("the past conversation", async () => (await log()).includes("typed in the terminal"));
  await until("the text", async () => (await field().inputValue()) === "not sent yet");
  await field().fill("");
});

it("does not change the conversation while the agent answers", async () => {
  await idle();
  const { id } = await chatTab();
  await say("slow");
  await until("the agent works", async () => (await stage.tabState(await chatTab())) === "working");
  await say("/resume");
  await page.locator(".toast", { hasText: "The agent is still answering" }).waitFor();
  expect(await page.getByRole("dialog").count()).toBe(0);
  expect(await field().inputValue()).toBe("/resume");
  await field().fill("");
  await button("Stop").click();
  await idle();
  expect((await chatTab()).id).toBe(id);
});

it("shows a crash and starts again", async () => {
  await idle();
  await say("/status");
  const email = page.getByRole("region", { name: "Status", exact: true }).getByText("me@test.example");
  await email.waitFor();
  const state = await stage.call("getState");
  const tab = await chatTab();
  assert(tab.kind === "chat");
  // A message from the text field would close the panel.
  await stage.call("chatSend", tab.id, { text: "crash", images: [] });
  await page.getByText("the stand-in has crashed").first().waitFor();
  await email.waitFor();
  // The address is of the old account, and no agent of the new one runs yet.
  const current = accountOfTab(state, tab);
  const other = accountsOf(state, project, "claude").find(({ id }) => id !== current?.id);
  assert(other);
  assert.deepEqual(await stage.call("switchAccount", project.id, other.id, { tabId: tab.id }), { status: "ok" });
  await email.waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await button("Start again").click();
  await idle();
  await say("alive again");
  await until("the answer", async () => (await log()).includes("got: alive again"));
});

it("ends the agent with its tab", async () => {
  const tab = await chatTab();
  assert(tab.kind === "chat");
  await idle();
  await stage.call("closeTab", tab.id);
  await until("the agent ends", async () => running(AGENT, String(tab.sessionId)) === 0);
  assert(readFileSync(join(stage.folder, "made.txt"), "utf8").startsWith("one"));
  assert.deepEqual(stage.problems, []);
});
