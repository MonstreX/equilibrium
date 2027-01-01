import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { serve } from "./browsing";
import { installCodex } from "./codex-guard";
import { codexConfig, startModel } from "./codex-model.mjs";
import { PNG, startStage, until } from "./harness";

/** The real Codex with a profile of the test and a stand-in for the model. */
const stage = await startStage("browser-codex", (home) => {
  installCodex(join(home, "..", "codex"));
  mkdirSync(join(home, ".codex"));
  writeFileSync(join(home, ".codex", "auth.json"), JSON.stringify({ OPENAI_API_KEY: "test" }));
});
const model = await startModel();
const folders = [stage.folder, stage.folder.toLowerCase()];
writeFileSync(join(stage.home, ".codex", "config.toml"), codexConfig((model.address() as AddressInfo).port, folders));
const server = await serve((_request, response) => {
  response.writeHead(200, { "content-type": "text/html" }).end("<title>Shop</title><h1>Goods</h1>");
});
const { port } = server;
afterAll(() => {
  model.close();
  server.close();
});

const { project } = stage;
await stage.call("setActiveProject", project.id);
const button = (name: string) => stage.page.getByRole("button", { name, exact: true });

it("gives the browser to a chat, which asks only about other sites", async () => {
  const chat = await stage.call("openChat", project.id, { provider: "codex" });
  const send = (text: string) => stage.call("chatSend", chat.id, { text, images: [] });
  const log = () => stage.page.getByRole("log").innerText();
  await send(`browse open {"url":"localhost:${port}"}`);
  await until("the page", async () => (await log()).includes("Title: Shop"), 25_000);
  await stage.page.getByText("Browser: open page").waitFor();
  await until("the end of the answer", async () => (await stage.tabState(chat)) === "idle");
  await send(`browse open {"url":"http://shop.test:${port}"}`);
  await button("Allow until the end of the answer").waitFor();
  assert.equal(await stage.tabState(chat), "attention");
  await button("Deny").click();
  await until("the refusal", async () => (await log()).includes("has not allowed"));
});

it("keeps it in a conversation that goes on after a failure", async () => {
  const chat = (await stage.call("getState")).tabs.find(({ kind }) => kind === "chat");
  assert(chat);
  await stage.kill();
  await stage.start();
  await until("the chat", async () => (await stage.tabState(chat)) === "idle", 25_000);
  await stage.call("chatSend", chat.id, { text: 'browse evaluate {"code":"40 + 2"}', images: [] });
  const items = async () => JSON.stringify((await stage.call("chatOpen", chat.id)).items);
  await until("the answer of the page", async () => /"result":"42/.test(await items()), 25_000);
});

it("shows pictures and pages in its chat, and they are there again after a restart", async () => {
  const chat = (await stage.call("getState")).tabs.find(({ kind }) => kind === "chat");
  assert(chat);
  const show = async (text: string) => {
    await until("the agent rests", async () => (await stage.tabState(chat)) === "idle", 25_000);
    await stage.call("chatSend", chat.id, { text: `show ${text}`, images: [] });
  };
  const feed = () => stage.page.getByRole("log");
  const picture = () => feed().getByRole("img", { name: "By Codex" });
  const words = () => feed().locator(".shown iframe").contentFrame().getByText("made by a script");
  const file = join(stage.folder, "codex.png");
  writeFileSync(file, Buffer.from(PNG, "base64"));
  await show('picture {"path":"codex.png","caption":"By Codex"}');
  await picture().waitFor({ timeout: 25_000 });
  await show(
    `page ${JSON.stringify({ html: "<p></p><script>document.querySelector('p').textContent = 'made by a ' + 'script'</script>", title: "Words" })}`,
  );
  await words().waitFor({ timeout: 25_000 });
  await until("the end", async () => (await stage.tabState(chat)) === "idle", 25_000);
  rmSync(file);
  await stage.kill();
  await stage.start();
  await picture().waitFor({ timeout: 25_000 });
  await words().waitFor({ timeout: 25_000 });
});

/** Codex takes Enter soon after fast typing for a part of a paste, so it is repeated. */
async function tell(tab: Tab, message: string, answer: RegExp): Promise<void> {
  await stage.page.waitForTimeout(1000);
  await stage.page.keyboard.type(message);
  let pressed = 0;
  await until(
    `the answer to "${message}"`,
    async () => {
      if (Date.now() - pressed > 3000) {
        await stage.page.waitForTimeout(500);
        await stage.page.keyboard.press("Enter");
        pressed = Date.now();
      }
      return answer.test(await stage.output(tab));
    },
    30_000,
  );
}

it.each(["powershell", "cmd"])("gives it to an agent typed by hand in %s", async (shell) => {
  const tab = await stage.openShell(project, shell);
  await stage.showTab(tab);
  await stage.type("codex");
  await until("the agent", async () => /OpenAI\s*Codex/.test(await stage.output(tab)), 25_000);
  await tell(tab, 'browse read {"a":1}', /heading.*Goods/s);
  expect((await stage.call("getState")).tabs.filter(({ kind }) => kind === "browser")).toHaveLength(1);
});
