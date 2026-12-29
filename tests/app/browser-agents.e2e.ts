import assert from "node:assert/strict";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { serve, signedIn } from "./browsing";
import { by, inLinux, pathInLinux, SHELL, startStage, until } from "./harness";
import { AGENTS_DIR } from "./setup";

/** Agents outside of the chats of Claude, servers in WSL, and a failure of the window. */
const server = await serve((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" }).end("<title>Shop</title><h1>Goods</h1>");
});
const { port } = server;
const LOCAL = `http://localhost:${port}/`;
afterAll(() => server.close());

const stage = await startStage("browser-agents", signedIn);
const { project } = stage;
const tabs = async () => (await stage.call("getState")).tabs;
/** Says whether the agents of this tab get the browser. */
const LOOK = by(
  'if (Test-Path "$env:ADE_RUN_DIR\\browser.json") { "is " + "there" } else { "is " + "gone" }',
  "test -e \"$ADE_RUN_DIR/browser.json\" && echo 'is ''there' || echo 'is ''gone'",
);
const OPEN = JSON.stringify({ name: "open", arguments: { url: LOCAL } });

/** The agent in the terminal opens the page through the program it was told about. */
async function browse(agent: Tab): Promise<void> {
  await stage.showTab(agent);
  await stage.type(`browse ${OPEN}`);
  await until("the page", async () => (await stage.output(agent)).includes("Title: Shop"), 20_000);
  await until("the program has ended", async () => (await stage.output(agent)).includes("server ended 0"));
}
const ready = (agent: Tab) =>
  until("the agent", async () => /messages=/.test(await stage.output(agent)), 20_000).then(() =>
    until("the agent rests", async () => (await stage.tabState(agent)) === "idle"),
  );

it("gives the browser to the agent the app has started in a terminal", async () => {
  const agent = await stage.call("openTerminal", project.id, { agent: "claude" });
  await ready(agent);
  await browse(agent);
  assert.equal((await tabs()).filter(({ kind }) => kind === "browser").length, 1);
});

it.each(by(["powershell", "cmd", "gitbash"], ["linux"]))(
  "gives it also to an agent typed by hand in %s",
  async (shell) => {
    const tab = await stage.openShell(project, shell);
    await stage.showTab(tab);
    await stage.type("claude");
    await ready(tab);
    await browse(tab);
  },
);

it("does not give it when the user has turned it off", async () => {
  await stage.call("updateSettings", { agentBrowser: false });
  const tab = await stage.openShell(project, SHELL);
  await stage.showTab(tab);
  await stage.type(LOOK);
  await until("the answer", async () => (await stage.output(tab)).includes("is gone"));
  await stage.call("updateSettings", { agentBrowser: true });
  await stage.type(LOOK);
  await until("the file is back", async () => (await stage.output(tab)).includes("is there"));
});

/**
 * Windows itself passes localhost on to WSL, and sometimes it stops doing so until WSL is started again. The server in the
 * terminal is asked, without the app: WSL ends one in the background together with the command that has started it.
 */
const reachesWsl = () =>
  until("WSL", () => fetch("http://127.0.0.1:48317/").then(Boolean, () => false), 5000).catch(() => false);

it("opens a server in Linux, also one that is just being started", async ({ skip }) => {
  await stage.call("setActiveProject", stage.linuxProject.id);
  const shell = await stage.openShell(stage.linuxProject, stage.linuxProject.env);
  await stage.showTab(shell);
  inLinux(`echo '<title>From Linux</title>' > ${stage.linuxFolder}/index.html`);
  await stage.type("python3 -u -m http.server 48317 --bind 127.0.0.1");
  await until("the server", async () => (await stage.output(shell)).includes("Serving HTTP"));
  const tab = await stage.call("openBrowser", stage.linuxProject.id, "localhost:48317");
  if (!(await reachesWsl())) {
    await stage.page.getByText("Windows may have stopped passing localhost on to WSL").waitFor();
    skip("Windows does not pass localhost on to WSL at this moment");
  }
  await until("the page", async () => (await tabs()).find(({ id }) => id === tab.id)?.title === "From Linux");
});

it("reaches an agent in Linux", async () => {
  const shell = await stage.openShell(stage.linuxProject, stage.linuxProject.env);
  await stage.showTab(shell);
  // Only the stand-in for the agent: the real one must not be started here.
  const script = pathInLinux(join(AGENTS_DIR, "fake-mcp.mjs"));
  await stage.type(`CALL='${OPEN}' node '${script}' "$ADE_RUN_DIR/browser.json"`);
  await until("the page", async () => (await stage.output(shell)).includes("Title: Shop"), 25_000);
  await until("the program has ended", async () => (await stage.output(shell)).includes("server ended 0"));
});

it("ends only the action when the window fails, and the agent goes on", async () => {
  await stage.call("setActiveProject", project.id);
  const chat = await stage.call("openChat", project.id, {});
  const send = (text: string) => stage.call("chatSend", chat.id, { text, images: [] });
  const said = async () => {
    const { items } = await stage.call("chatOpen", chat.id);
    return items.map((item) => (item.type === "text" ? item.text : "")).join("\n");
  };
  await send(`browse open {"url":"${LOCAL}"}`);
  await until("the page", async () => (await said()).includes("Title: Shop"));
  await send('browse evaluate {"code":"await new Promise((done) => setTimeout(done, 14000))"}');
  await until("the agent drives", async () => (await stage.call("browserAgents")).driven.length > 0);
  const core = await stage.corePid();
  await stage.killApp();
  await stage.start();
  assert.equal(await stage.corePid(), core);
  await until("the end of the action", async () => (await said()).includes("window of the app has failed"));
  await send("browse read");
  await until("the page is there again", async () => /heading "Goods"[\s\S]*done read/.test(await said()));
  expect((await tabs()).some(({ kind, title }) => kind === "browser" && title === "Shop")).toBe(true);
});

it("reports no defects of the page", () => {
  assert.deepEqual(stage.problems, []);
});
