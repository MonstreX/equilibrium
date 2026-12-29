import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import electron from "electron";
import { it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { by, CMD, LINUX, running, startStage, until, WAITER } from "./harness";

const stage = await startStage("background");
const { project, linuxProject } = stage;
const mark = String(Date.now() % 100_000);
const toast = () => stage.page.locator(".toast").first();
const log = async () => stage.page.getByRole("log").innerText();
/** After a new start the page gets the old output with the answer to `attach`, so only new output is seen here. */
const says = (tab: Tab, answer: string) => until(answer, async () => (await stage.output(tab)).includes(answer));

let cmd: Tab;
let linux: Tab;
let chat: Tab;

it("goes on with shells and an answer while the app has failed", async () => {
  cmd = await stage.openShell(project, CMD);
  await stage.type(by("set KEPT=value", "KEPT=value"));
  await stage.type(by(`start /b ping -n 7${mark} 127.0.0.1 > nul`, `sleep 7${mark} &`));
  linux = await stage.openShell(linuxProject, LINUX);
  await stage.type("KEPT=linux");
  chat = await stage.call("openChat", project.id, {});
  await stage.call("setActiveTab", project.id, chat.id);
  await stage.call("chatSend", chat.id, { text: "slow", images: [] });
  await until("the agent works", async () => (await stage.tabState(chat)) === "working");
  const core = await stage.corePid();
  const tabs = async () => (await stage.call("getState")).tabs;
  await until("the agent has the message", async () =>
    (await tabs()).some((tab) => tab.kind === "chat" && tab.sessionId && tab.waiting?.length === 0),
  );
  const before = await tabs();

  await stage.killApp();
  await stage.start();
  assert.equal(await stage.corePid(), core);
  await until("the message", async () => (await toast().innerText()).includes("kept working"));
  assert.equal(await stage.page.locator(".toast").count(), 1);
  assert.deepEqual(await tabs(), before);
  assert.equal(await stage.tabState(chat), "working");
  // The answer that was under way comes to its end.
  await stage.call("chatInterrupt", chat.id);
  await until("the agent rests", async () => (await stage.tabState(chat)) === "idle");
  await stage.call("chatSend", chat.id, { text: "after the failure", images: [] });
  await until("the next answer", async () => (await log()).includes("got: after the failure"));

  assert.equal(running(WAITER, `7${mark}`), 1);
  await stage.showTab(cmd);
  await stage.type(by("echo %KEPT%-still", 'echo "$KEPT-still"'));
  await says(cmd, "value-still");
  await stage.showTab(linux);
  await stage.type('echo "$KEPT-still"');
  await says(linux, "linux-still");
});

it("starts the core again if it fails, and restores the tabs", async () => {
  const core = await stage.corePid();
  process.kill(core, "SIGKILL");
  await until("a new core", async () => {
    const now = await stage.corePid().catch(() => core);
    return now !== core;
  });
  await stage.page.waitForFunction(() => !("printed" in window));
  await stage.page.waitForSelector(".workspace");
  await stage.record();
  await until("the message", async () => (await toast().innerText()).includes("ended with a crash"));
  // Windows has ended the programs of the tabs together with the core.
  assert.equal(running(WAITER, `7${mark}`), 0);
  await stage.showTab(cmd);
  await until("a new shell", async () => (await stage.tabState(cmd)) === "idle");
  await stage.type(by("echo [%KEPT%]", 'echo "[$KEPT]"'));
  await says(cmd, by("[%KEPT%]", "[]"));
  await stage.call("setActiveTab", project.id, chat.id);
  await until("the conversation", async () => (await log()).includes("got: after the failure"));
});

/** Answers the questions of the app and writes them down, also after its end. */
const standIn = (response: number) =>
  stage.app.evaluate(
    ({ dialog }, [file, answer]) => {
      const { appendFileSync } = process.getBuiltinModule("node:fs");
      dialog.showMessageBox = async (options: unknown) => {
        appendFileSync(String(file), JSON.stringify(options));
        return { response: Number(answer), checkboxChecked: false };
      };
      dialog.showErrorBox = (title, content) => appendFileSync(String(file), `${title} ${content}`);
    },
    [asked, response] as const,
  );
const asked = join(stage.dataDir, "asked.txt");
const questions = () => (existsSync(asked) ? readFileSync(asked, "utf8") : "");
const savedState = () => JSON.parse(readFileSync(join(stage.dataDir, "state.json"), "utf8"));

it("asks before it starts a core that fails again and again", async () => {
  await standIn(0);
  for (let count = 0; count < 4; count++) {
    const core = await stage.corePid();
    process.kill(core, "SIGKILL");
    await until("a new core", async () => (await stage.corePid().catch(() => core)) !== core);
  }
  await until("the question", async () => questions().includes("keeps crashing"));
  await until("the page works", async () => (await stage.call("getState").catch(() => null)) !== null);
});

it("leaves no core if the app is closed while a new one starts", async () => {
  process.kill(await stage.corePid(), "SIGKILL");
  await stage.app.close();
  await assert.rejects(stage.corePid());
  await stage.start();
});

it("shows what could not be saved at the end", async () => {
  await standIn(0);
  // A folder in the place of the file: nothing can be written there.
  const temporary = join(stage.dataDir, "state.json.tmp");
  mkdirSync(temporary);
  await stage.app.close();
  await until("the message", async () => questions().includes("closed with an error"));
  await assert.rejects(stage.corePid());
  rmdirSync(temporary);
});

it("ends a forgotten core after its rest, and says so at the next start", async () => {
  const script = join(import.meta.dirname, "../../out/main/core.js");
  const scripts = join(import.meta.dirname, "../../resources/shell");
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  const core = spawn(electron as unknown as string, [script, stage.dataDir, scripts, "1000"], { env, stdio: "ignore" });
  const [code] = await once(core, "exit");
  assert.equal(code, 0);
  await assert.rejects(stage.corePid());
  assert.equal(savedState().open, true);
  await stage.start();
  await until("the message", async () => (await toast().innerText()).includes("ended with a crash"));
});

it("loses nothing and tells of no failure when the core fails while it ends everything", async () => {
  // Its end takes the core long enough to be met by the failure.
  await stage.openShell(project, CMD);
  const core = await stage.corePid();
  const closed = stage.app.close();
  await until("the first save", async () => savedState().open === false);
  process.kill(core, "SIGKILL");
  await closed;
  const { tabs } = savedState();
  await stage.start();
  assert.deepEqual((await stage.call("getState")).tabs, tabs);
  assert.equal(await stage.page.locator(".toast").count(), 0);
});

it("leaves no core after an ordinary end", async () => {
  const core = await stage.corePid();
  await stage.app.close();
  assert.throws(() => process.kill(core, 0));
  await assert.rejects(stage.corePid());
  await stage.start();
});
