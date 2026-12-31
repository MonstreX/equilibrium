import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChatTab, Project, Tab } from "../../src/shared/types";
import { pathInLinux, until } from "./harness";
import { ServerWindow } from "./server-window";
import { onServer, whyNoStand } from "./ssh-stand";

/** The connection is cut at the worst moments: nothing is missing afterwards, and nothing is there twice. */
describe.skipIf(whyNoStand())("work on a server whose connection breaks", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-cut");
  const { stand, stage } = server;
  const { page } = stage;
  const path = `${stand.home}/work`;
  const source = (name: string) => pathInLinux(join(import.meta.dirname, name));
  onServer(`set -e
cd ${stand.home}
mkdir work .claude
echo '{}' > .claude/.credentials.json
tr -d '\\r' < '${source("fake-claude.sh")}' > bin/claude
cp '${source("fake-chat.mjs")}' bin/
chmod +x bin/*`);
  let project: Project;
  let terminal: Tab;
  let chat: ChatTab;

  const field = () => page.getByRole("textbox", { name: "Message", exact: true });
  const log = () => page.getByRole("log").innerText();
  const count = async (text: string) => (await log()).split(text).length - 1;
  const rests = () => until("the agent rests", async () => (await stage.tabState(chat)) === "idle", 30_000);
  async function say(text: string): Promise<void> {
    await field().fill(text);
    await page.keyboard.press("Enter");
  }

  it("shows every line of a terminal once", async () => {
    // Without a graphics card the rows of a terminal are elements of the page, which can be read.
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    project = await server.addProject(path);
    terminal = await server.terminal(project);
    const rows = page.locator(".terminal-view--current:not([hidden]) .xterm-rows");
    await stage.type("for i in $(seq 101 130); do echo row-$i; sleep 0.2; done");
    await until("the first rows", async () => (await stage.output(terminal)).includes("row-105"));
    await server.cut();
    await page.waitForTimeout(1500);
    await server.comeBack();
    // Read back from the screen of the terminal as the user sees it.
    const seen = async (): Promise<string[]> => (await rows.innerText()).match(/row-\d+/g) ?? [];
    await until("the last row", async () => (await seen()).includes("row-130"), 20_000);
    const shown = await seen();
    const last = Array.from({ length: shown.length }, (_, index) => `row-${131 - shown.length + index}`);
    expect(shown.length).toBeGreaterThan(10);
    expect(shown).toEqual(last);
    await stage.type("echo alive-$((40+2))");
    await until("the shell", async () => (await rows.innerText()).includes("alive-42"));
  }, 90_000);

  it("shows an answer that has gone on meanwhile once", async () => {
    chat = (await stage.call("openChat", project.id, { provider: "claude" })) as ChatTab;
    await field().waitFor();
    await say("many");
    await until("the first words", async () => (await log()).includes("First I look."), 20_000);
    await server.cut();
    // What was said stays readable, and nobody can send anything.
    expect(await count("First I look.")).toBe(1);
    await field().fill("typed without a connection");
    await page.keyboard.press("Enter");
    expect(await field().inputValue()).toBe("typed without a connection");
    expect(await page.locator(".composer__send").isDisabled()).toBe(true);
    await stage.shot("server-parted");
    await page.waitForTimeout(1500);
    await server.comeBack();
    await until("the end of the answer", async () => (await log()).includes("All is done."), 20_000);
    await rests();
    expect(await count("First I look.")).toBe(1);
    expect(await count("All is done.")).toBe(1);
    expect(await field().inputValue()).toBe("typed without a connection");
    await field().fill("");
  }, 90_000);

  it("still waits for the answer to a question of the agent", async () => {
    await say("write");
    const allow = page.getByRole("button", { name: "Allow", exact: true });
    await allow.waitFor({ timeout: 20_000 });
    await server.cut();
    await server.comeBack();
    await allow.waitFor();
    expect(await allow.count()).toBe(1);
    await allow.click();
    await until("the answer", async () => (await log()).includes("written"), 20_000);
    await rests();
    expect(onServer(`cat ${path}/made.txt`)).toBe("one\ntwo");
  }, 90_000);

  it("sends a message once, whether it has arrived before the cut or not", async () => {
    // It arrives, and the answer to the call does not come back any more.
    stand.line.delay = 1500;
    await say("arrives anyway");
    await page.waitForTimeout(2300);
    await server.cut();
    stand.line.delay = 0;
    await server.comeBack();
    await until("the answer", async () => (await log()).includes("got: arrives anyway"), 20_000);
    expect(await count("got: arrives anyway")).toBe(1);
    expect(await field().inputValue()).toBe("");
    await rests();
    // This one never leaves.
    stand.line.freeze();
    await say("does not arrive");
    await page.waitForTimeout(500);
    stand.line.isDown = true;
    stand.line.cut();
    stand.line.thaw();
    await server.parted.waitFor();
    await until("the text", async () => (await field().inputValue()) === "does not arrive");
    await server.comeBack();
    await page.waitForTimeout(1000);
    expect(await field().inputValue()).toBe("does not arrive");
    expect(await log()).not.toContain("does not arrive");
    await field().press("Enter");
    await until("the answer", async () => (await log()).includes("got: does not arrive"), 20_000);
    expect(await count("got: does not arrive")).toBe(1);
  }, 120_000);

  it("gives back a message that waited for its turn when the core there has ended", async () => {
    await rests();
    await say("pause");
    await until("the agent works", async () => (await stage.tabState(chat)) === "working");
    await say("waits for its turn");
    const waiting = async () => {
      const tab = (await stage.call("getState")).tabs.find(({ id }) => id === chat.id);
      return tab?.kind === "chat" && (tab.waiting?.length ?? 0) > 0;
    };
    await until("the queue", waiting);
    // The core saves its state a moment later.
    await page.waitForTimeout(1500);
    onServer(`kill -9 ${server.corePid()}`);
    await until("the text", async () => (await field().inputValue()) === "waits for its turn", 60_000);
    await field().press("End");
    await page.keyboard.type("!");
    const there = async () => {
      const tab = (await stage.call("getState")).tabs.find(({ id }) => id === chat.id);
      return tab?.kind === "chat" && tab.draft === "waits for its turn!";
    };
    await until("the same text there", there);
    await field().fill("");
  }, 120_000);

  it("keeps what was typed without a connection when the app is closed before it is back", async () => {
    await rests();
    await server.cut();
    await field().fill("kept over the night");
    await stage.app.close();
    stand.line.isDown = false;
    await stage.start();
    await server.online();
    const message = stage.page.getByRole("textbox", { name: "Message", exact: true });
    await until("the text", async () => (await message.inputValue()) === "kept over the night", 30_000);
    const there = async () => {
      const tab = (await stage.call("getState")).tabs.find(({ id }) => id === chat.id);
      return tab?.kind === "chat" && tab.draft === "kept over the night";
    };
    await until("the same text there", there);
  }, 90_000);
});
