import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { accountOfTab } from "../../src/shared/accounts";
import type { ChatTab, Project, Tab, TerminalTab } from "../../src/shared/types";
import { isLinux, PNG, pathInLinux, until } from "./harness";
import { ServerWindow } from "./server-window";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

const HELPER = "own:7f0d3c0a-52a5-4b0e-9d7c-3f1f6f0f6a01";

/** Chats, accounts and logins on a server, with stand-ins for the agents. */
describe.skipIf(whyNoStand())("agents on a server", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-chat");
  const { stand, stage } = server;
  const { page } = stage;
  const path = `${stand.home}/work`;
  const source = (name: string) => pathInLinux(join(import.meta.dirname, name));
  onServer(`set -e
cd ${stand.home}
mkdir work .claude .claude-acc2 late
echo '{}' | tee .claude/.credentials.json > .claude-acc2/.credentials.json
tr -d '\\r' < '${source("fake-claude.sh")}' > bin/stand-claude
cp '${source("fake-chat.mjs")}' '${source("fake-acp.mjs")}' bin/
cat > bin/claude <<'END'
#!/bin/sh
# Without a login in its profile it says so, and its login wants a code from a page in the browser.
profile="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
case "$*" in
  "auth status") [ -f "$profile/.credentials.json" ] || { echo '{"loggedIn": false}'; exit 1; } ;;
  "auth login")
    echo "Open https://login.example/ and paste the code:"
    read -r code
    echo "{\\"code\\": \\"$code\\"}" > "$profile/.credentials.json"
    exit ;;
esac
exec "$(dirname "$0")/stand-claude" "$@"
END
cat > bin/codex <<'END'
#!/usr/bin/env node
// Nobody is logged in there.
const args = process.argv.slice(2);
if (args[0] !== "app-server") console.log("codex args=[" + args.join(" ") + "]");
if (args.includes("login") && !args.includes("--device-auth")) {
  // As the real one it waits for the answer of the page, and ends with it.
  const page = require("node:http").createServer((request, answer) => {
    answer.end("from-the-server", () => request.url === "/end" && process.exit(1));
  });
  page.listen(1455, "127.0.0.1");
} else if (args[0] === "app-server")
  require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
    const { id } = JSON.parse(line);
    if (id !== undefined) console.log(JSON.stringify({ id, result: { account: null } }));
  });
END
chmod +x bin/*`);
  let project: Project;

  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const field = () => page.getByRole("textbox", { name: "Message", exact: true });
  const log = () => page.getByRole("log").innerText();
  const session = () => page.getByRole("dialog", { name: "Session" });
  const row = (text: string) => session().locator(".worker", { hasText: text });
  const active = async <T extends Tab = ChatTab>() => {
    const { tabs, activeTabs } = await stage.call("getState");
    return tabs.find(({ id }) => id === activeTabs[project.id]) as T;
  };
  const rests = () => until("the agent rests", async () => (await stage.tabState(await active())) === "idle", 20_000);
  async function say(text: string): Promise<void> {
    await field().fill(text);
    await page.keyboard.press("Enter");
  }
  async function talk(text: string, answer: string): Promise<void> {
    await say(text);
    await until(`the answer to "${text}"`, async () => (await log()).includes(answer), 20_000);
    await rests();
  }
  const cut = () => server.cut();
  const comeBack = () => server.comeBack();
  /** Gives the message field files as a paste does. */
  const paste = () =>
    page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>("#test-file");
      const clipboardData = new DataTransfer();
      for (const file of input?.files ?? []) clipboardData.items.add(file);
      document
        .querySelector(".composer textarea")
        ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    });

  it("offers the accounts of the server only, and talks to its agent", async () => {
    // One with the same name on this computer.
    await stage.call("addAccount", { provider: "claude", env: host.env, name: "acc2" });
    project = await server.addProject(path);
    stand.line.delay = 75;
    await page.locator(".empty-project").getByRole("button", { name: "Session with an agent…" }).click();
    await row("Main").getByText("ready", { exact: true }).waitFor();
    expect(await row("acc2").count()).toBe(1);
    await row("Codex").getByText("not logged in").waitFor();
    await stage.shot("server-session");
    await session().getByRole("radio", { name: "Chat", exact: true }).check();
    await session().getByRole("button", { name: "Open", exact: true }).click();
    await session().waitFor({ state: "detached" });
    await field().waitFor();
    await talk("where", `linux ${path} ${stand.home}/.claude`);
    await until("the title", async () => (await active()).title === "where");
    await page.locator(".status-bar .usage__part--five-hours", { hasText: "33%" }).waitFor();
    await stage.shot("server-chat");
  }, 120_000);

  it("acts there after a permission", async () => {
    await say("write");
    await button("Allow").click({ timeout: 20_000 });
    await until("the file", async () => onServer(`cat ${path}/made.txt 2>/dev/null || true`) === "one\ntwo");
    await rests();
  }, 60_000);

  it("takes pictures of this computer, and says that other files are out of reach", async () => {
    const [picture, other] = ["a.png", "a.txt"].map((name) => join(stage.folder, name));
    writeFileSync(picture, Buffer.from(PNG, "base64"));
    writeFileSync(other, "text");
    await page.evaluate(() => {
      const input = Object.assign(document.createElement("input"), { type: "file", id: "test-file", multiple: true });
      document.body.append(input);
    });
    await page.setInputFiles("#test-file", [picture, other]);
    await paste();
    await page.getByRole("img", { name: "Attachment" }).waitFor();
    await page.getByText("does not reach the files of this computer").waitFor();
    expect(await field().inputValue()).toBe("");
    await talk("look", "got: [image] look");
  }, 60_000);

  it("shows pictures and pages of the agent there", async () => {
    const isLoaded = (name: string) =>
      until(`the picture "${name}"`, () =>
        page
          .getByRole("log")
          .getByRole("img", { name })
          .evaluate((one) => one instanceof HTMLImageElement && one.complete && one.naturalWidth > 0),
      );
    await talk("shoot it", "did shoot it");
    await page.locator(".with-pictures .picture--small img").waitFor();
    await talk("draw http://127.0.0.1:1/far.png", "did draw");
    await isLoaded("The chart");
    await talk('show picture {"path":"chart.png","caption":"By the tool"}', "did show picture");
    await isLoaded("By the tool");
    const html = "<p></p><script>document.querySelector('p').textContent = 'made by a ' + 'script'</script>";
    await talk(`show page ${JSON.stringify({ html, title: "Words" })}`, "did show page");
    await page.locator(".shown iframe").contentFrame().getByText("made by a script").waitFor();
    // The copies are on the server, too.
    onServer(`rm ${path}/chart.png`);
    await cut();
    await comeBack();
    await isLoaded("The chart");
  }, 120_000);

  it("goes on under another account, and answers aside", async () => {
    const list = await stage.chooser();
    const other = list.locator(".chooser__worker", { hasText: "acc2" });
    await other.locator(".usage").waitFor();
    expect(await other.count()).toBe(1);
    await other.getByRole("button").click();
    await until("the other account", async () => {
      const app = await stage.call("getState");
      return accountOfTab(app, await active())?.name === "acc2";
    });
    await rests();
    await talk("who", "profile .claude-acc2 got: who");
    await say("/btw what");
    await page.getByText(/aside what after/).waitFor({ timeout: 20_000 });
    await page.keyboard.press("Escape");
  }, 60_000);

  it("moves into a terminal and back", async () => {
    const { sessionId } = await active();
    await button("Continue in a terminal").click();
    const terminal = await until("the terminal", async () => {
      const tab = await active<Tab>();
      return tab.kind === "terminal" ? tab : undefined;
    });
    expect(terminal.agent?.sessionId).toBe(sessionId);
    await until("the same conversation", async () => {
      const printed = (await stage.output(terminal)).replaceAll(/\r?\n/g, "");
      return printed.includes(`profile=[${stand.home}/.claude-acc2]`) && printed.includes(String(sessionId));
    });
    await button("Continue in a chat").click();
    await until("the history", async () => (await log()).includes("got: who"), 20_000);
    await rests();
  }, 60_000);

  it("finds an agent that was installed meanwhile, and lets it go on in the same chat", async () => {
    await stage.call("updateSettings", { ownAgents: [{ id: HELPER, name: "Helper", command: "helper" }] });
    await stage.sessions("New");
    await row("Helper").getByText("not installed").waitFor();
    await page.keyboard.press("Escape");
    // Only the file for shells in which somebody types knows its folder.
    onServer(`cd ${stand.home}
printf '#!/bin/sh\\nexec node "%s/bin/fake-acp.mjs"\\n' ${stand.home} > late/helper; chmod +x late/helper
echo 'PATH="$PATH:${stand.home}/late"' > .bashrc; echo '. "$HOME/.bashrc"' >> .profile`);
    // Those who look within a moment get the answer of before.
    await page.waitForTimeout(5000);
    const list = await stage.chooser();
    await list.getByRole("group", { name: "Helper" }).locator(".chooser__worker > .menu__item").first().click();
    expect(await list.getByRole("button", { name: /^Open a conversation of/ }).count()).toBe(1);
    await list.getByRole("button", { name: "Switch", exact: true }).click();
    await list.waitFor({ state: "detached" });
    await until("the other agent", async () => (await active()).provider === HELPER);
    await talk("second question", "echo (fake/small, low, build): second question");
    expect(await log()).toContain("got: who");
  }, 60_000);

  it("keeps what was typed while the server is away, and tells once of the answer that has come meanwhile", async () => {
    // Nothing appears on the screen of the person at the computer.
    await stage.app.evaluate(({ BrowserWindow, Notification }) => {
      const shown: Electron.Notification[] = [];
      Object.assign(globalThis, { shown });
      Notification.prototype.show = function show() {
        shown.push(this);
      };
      BrowserWindow.prototype.isFocused = () => false;
    });
    const notes = () =>
      stage.app.evaluate(() =>
        (globalThis as unknown as { shown: Electron.Notification[] }).shown.map(({ body }) => body),
      );
    await stage.call("updateSettings", { notifyDone: true });
    const chat = await stage.call("openChat", project.id, { provider: "claude", title: "Pause" });
    await field().waitFor();
    await say("pause");
    await until("the work", async () => (await stage.tabState(chat)) === "working");
    await field().fill("half a message");
    await stage.sessions("New");
    await row("Main").waitFor();
    await cut();
    // Nothing of this computer takes its place.
    await session()
      .locator(".remark", { hasText: `${SshStand.NAME} is not connected.` })
      .waitFor();
    expect(await session().locator(".worker").count()).toBe(0);
    await page.keyboard.press("Escape");
    await session().waitFor({ state: "detached" });
    await page.waitForTimeout(5000);
    expect(await notes()).toEqual([]);
    await comeBack();
    await until("the answer", async () => (await log()).includes("The pause is over."), 20_000);
    expect(await field().inputValue()).toBe("half a message");
    await until("the notice", async () => (await notes()).length > 0);
    await stage.call("setActiveProject", stage.project.id);
    await stage.app.evaluate(() =>
      (globalThis as unknown as { shown: Electron.Notification[] }).shown[0].emit("click", {} as never),
    );
    await until("the tab of the agent", async () => (await stage.call("getState")).activeProjectId === project.id);
    await cut();
    await comeBack();
    await field().waitFor();
    await page.waitForTimeout(1000);
    expect(await notes()).toEqual(["The agent has finished."]);
    await field().fill("");
  }, 120_000);

  it("lets the agent work while the app is closed", async () => {
    const core = server.corePid();
    await say("pause");
    await until("the work", async () => (await stage.tabState(await active())) === "working");
    const { id } = await active();
    await stage.app.close();
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await stage.start();
    await server.online();
    expect(server.corePid()).toBe(core);
    await until("the tab", async () => (await stage.call("getState")).tabs.some((tab) => tab.id === id), 20_000);
    await stage.call("setActiveProject", project.id);
    const twice = async () => (await stage.page.getByRole("log").innerText()).split("The pause is over.").length === 3;
    await until("both answers", twice, 20_000);
  }, 120_000);

  it("logs in there with a code from the browser of this computer", async () => {
    const at = stage.page;
    const settings = at.getByRole("dialog", { name: "Settings" });
    await at.getByRole("button", { name: "Settings", exact: true }).click();
    await settings.getByRole("button", { name: "Agents and accounts", exact: true }).click();
    await settings.getByRole("button", { name: "Add…" }).click();
    await settings.getByLabel("Name of the new account").fill("fresh");
    await settings.getByLabel("Environment").selectOption({ label: SshStand.NAME });
    await settings.getByRole("button", { name: "Add and log in" }).click();
    const window = at.locator("dialog", { has: at.locator(".login-window") });
    await window.getByText(`The agent runs on ${SshStand.NAME}.`).waitFor({ timeout: 20_000 });
    const tab = await until("the login", async () =>
      (await stage.call("getState")).tabs.find((one): one is TerminalTab => one.kind === "terminal" && !!one.login),
    );
    const asks = async () => (await stage.output(tab)).includes("paste the code:");
    await until("the question for the code", asks, 20_000);
    await stage.shot("server-login");
    await window.locator(".xterm-helper-textarea").focus();
    await stage.type("the-code");
    await window.waitFor({ state: "detached", timeout: 20_000 });
    expect(onServer(`cat ${stand.home}/.claude-fresh/.credentials.json`)).toContain("the-code");
    await settings.locator(".agents__account", { hasText: "fresh" }).getByText("ready", { exact: true }).waitFor();
    await at.keyboard.press("Escape");
  }, 90_000);

  it("gives Codex the login that needs no browser on the server", async () => {
    await stage.sessions("New");
    const codex = stage.page.getByRole("dialog", { name: "Session" }).locator(".worker", { hasText: "Codex" });
    await codex.getByRole("button", { name: "Log in" }).click({ timeout: 20_000 });
    await stage.page.locator(".login-next").getByText(`The agent runs on ${SshStand.NAME}.`).waitFor();
    const tab = await until("the tab", async () => {
      const one = await active<Tab>();
      return one?.kind === "terminal" ? one : undefined;
    });
    // The app adds an option for the title of the terminal.
    await until("the command", async () => /codex args=\[.*login --device-auth\]/.test(await stage.output(tab)));
    assert(tab.login);
  }, 60_000);

  // On Linux the stand is this computer, and there is only one such port.
  it.skipIf(isLinux)(
    "leads the browser to the login on the server, if the user wants that",
    async () => {
      const line = stage.page.locator(".login-next");
      const answer = (path = "") =>
        fetch(`http://127.0.0.1:1455/${path}`).then(
          (reply) => reply.text(),
          (error) => error.cause.code,
        );
      const codes = async () => (await stage.output(tab)).split("login --device-auth]").length;
      expect(await answer()).toBe("ECONNREFUSED");
      const tab = (await active<TerminalTab>()) as TerminalTab;
      const before = await codes();
      const choose = (name: string) => line.getByRole("button", { name }).click();
      await choose("Log in through the browser");
      await line.getByText("The app passes the answer of the page on to the server.").waitFor();
      await until("the usual login", async () =>
        /codex args=\[(?!.*device-auth).*login\]/.test(await stage.output(tab)),
      );
      const isThere = () => until("the page", async () => (await answer()) === "from-the-server", 15_000);
      const isClosed = () => until("the closed port", async () => (await answer()) === "ECONNREFUSED", 5000);
      await isThere();
      await choose("Log in with a code");
      await until("the code", async () => (await codes()) > before);
      await isClosed();
      // It is over with the command as well, and nobody has to say so.
      await choose("Log in through the browser");
      await isThere();
      expect(await answer("end")).toBe("from-the-server");
      await line.getByRole("button", { name: "Log in through the browser" }).waitFor();
      await isClosed();
    },
    60_000,
  );

  it("has made no defect in the page", () => {
    expect(stage.problems).toEqual([]);
  });
});
