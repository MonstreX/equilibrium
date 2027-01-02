import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { ChatTab } from "../../src/shared/types";
import { startStage, until } from "./harness";

/** The input field of a chat, besides sending: what was sent before, a quote, and a text put aside. */
const stage = await startStage("composer", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
});
const { project } = stage;
await stage.call("setActiveProject", project.id);
// A test selects text here, and the clipboard belongs to the user of this computer.
await stage.call("updateSettings", { copyOnSelect: false });

const field = () => stage.page.getByRole("textbox", { name: "Message", exact: true });
const button = (name: string | RegExp) => stage.page.getByRole("button", { name, exact: true });
const press = (keys: string) => stage.page.keyboard.press(keys);
const log = () => stage.page.getByRole("log");
const text = () => field().inputValue();
const chat = async () => {
  const { tabs, activeTabs } = await stage.call("getState");
  return tabs.find(({ id }) => id === activeTabs[project.id]) as ChatTab;
};
const is = (value: string) => until(`the field has "${value}"`, async () => (await text()) === value);
async function say(words: string): Promise<void> {
  await field().fill(words);
  await press("Enter");
  await log().getByText(`got: ${words}`).waitFor();
  await until("the rest", async () => (await stage.tabState(await chat())) === "idle");
}

it("brings back what was sent with the arrow keys", async () => {
  await stage.newSession("Claude Code", "Chat", "Main");
  await say("first words");
  await say("second words");
  await field().focus();
  await press("ArrowUp");
  await is("second words");
  await press("ArrowUp");
  await is("first words");
  // There is nothing before it.
  await press("ArrowUp");
  await is("first words");
  await press("ArrowDown");
  await is("second words");
  await press("ArrowDown");
  await is("");
  // So they do in one that was brought back, as soon as another key has moved the caret in it.
  await field().fill("upper line\nlower line");
  await press("Enter");
  await until("the rest", async () => (await stage.tabState(await chat())) === "idle");
  await press("ArrowUp");
  await is("upper line\nlower line");
  await press("Control+Home");
  await press("ArrowDown");
  await stage.page.keyboard.type("+");
  await is("upper line\n+lower line");
  await field().fill("");
  // In a text of the user the arrows only move.
  await stage.page.keyboard.type("my own");
  await press("ArrowUp");
  await is("my own");
  await field().fill("");
});

it("quotes what is selected in the answer", async () => {
  const answer = log().locator(".answer", { hasText: "got: first words" });
  await answer.locator("p").first().click({ clickCount: 3 });
  await button("Quote").waitFor();
  await stage.shot("composer-quote");
  // At the right edge it moves to the left instead of leaving the window.
  const { inner, right } = await button("Quote").evaluate((element) => {
    const left = element.style.getPropertyValue("--left");
    element.style.setProperty("--left", `${window.innerWidth - 5}px`);
    const { right } = element.getBoundingClientRect();
    element.style.setProperty("--left", left);
    return { inner: window.innerWidth, right };
  });
  expect(right).toBeLessThan(inner);
  await button("Quote").click();
  await until("the quote", async () => /^> .*got: first words\n\n$/.test(await text()));
  await button("Quote").waitFor({ state: "detached" });
  await stage.page.keyboard.type("why?");
  expect(await text()).toMatch(/got: first words\n\nwhy\?$/);
  await field().fill("");
});

it("puts a text aside and takes it back, also after a restart", async () => {
  await field().fill("a long thought");
  await press("Control+s");
  await is("");
  const shelf = () => stage.page.getByRole("region", { name: "Put aside" });
  await shelf().getByText("a long thought").waitFor();
  await stage.shot("composer-shelf");
  await say("something quick");
  await field().fill("another one");
  await button("Exchange with the text put aside").click();
  await is("a long thought");
  await shelf().getByText("another one").waitFor();
  await until("both are saved", async () => (await chat()).draft === "a long thought");
  await stage.page.waitForTimeout(800);
  await stage.app.close();
  await stage.start();
  await is("a long thought");
  await field().fill("");
  await shelf().getByRole("button", { name: "Take back" }).click();
  await is("another one");
  await shelf().waitFor({ state: "detached" });
  await field().fill("");
});

it("tells whether a message goes into the answer or waits", async () => {
  await field().fill("slow");
  await press("Enter");
  await field().fill("more");
  await button("Send into the answer").waitFor();
  await stage.call("updateSettings", { duringWork: "queue" });
  await button("Queue").click();
  await until("the message", async () => (await field().getAttribute("placeholder")) === "more");
  const more = stage.page.getByRole("list", { name: "Messages that are not sent yet" }).getByRole("listitem");
  await more.getByRole("button", { name: "Send now" }).click();
  await more.getByText("queued for the next step").waitFor();
  expect(await more.count()).toBe(1);
  expect(await more.getByRole("button", { name: "Send now" }).count()).toBe(0);
  await button("Stop").click();
  await until("the rest", async () => (await stage.tabState(await chat())) === "idle");
  await stage.call("updateSettings", { duringWork: "answer" });
});

it("shows the sign of the account on the tab and among the last sessions if there are several", async () => {
  const label = stage.page.locator(".tab-label[aria-current=true]");
  await label.locator(".account-sign").waitFor();
  expect(await label.getAttribute("title")).toContain("Main");
  await button("New tab").click();
  await stage.page.locator(".menu:popover-open .menu__text .account-sign").first().waitFor();
  await stage.shot("composer-signs");
  await press("Escape");
});

it("logs in from the settings without a project, and Esc in the terminal does not close the login", async () => {
  await stage.call("addAccount", {
    provider: "claude",
    env: (await stage.call("getState")).accounts[0].env,
    name: "New",
  });
  // This login waits for the user.
  writeFileSync(join(stage.home, ".claude-new", "ask"), "");
  for (const { id } of (await stage.call("getState")).projects) await stage.call("removeProject", id);
  await button("Settings").first().click();
  await button("Agents and accounts").click();
  await stage.page.locator(".agents__account", { hasText: "New" }).click();
  const details = stage.page.getByRole("region", { name: "New", exact: true });
  await details.getByText("not logged in").waitFor();
  await details.getByRole("button", { name: "Log in", exact: true }).click();
  const login = stage.page.getByRole("dialog", { name: /New/ });
  await login.waitFor();
  const [tab] = (await stage.call("getState")).tabs;
  await until("the question", async () => (await stage.output(tab)).includes("Press Enter to log in"));
  await stage.shot("login-window");
  // The terminal has the focus, so both keys are for the program in it.
  await press("Escape");
  await stage.page.waitForTimeout(500);
  expect(await login.count()).toBe(1);
  await press("Enter");
  await login.waitFor({ state: "detached" });
  await details.getByRole("button", { name: "Log in again" }).waitFor();
  expect((await stage.call("getState")).tabs).toEqual([]);
  expect((await stage.call("getState")).accounts.some(({ name }) => name === "New")).toBe(true);
});

it("reports no errors in the page", () => {
  expect(stage.problems).toEqual([]);
});
