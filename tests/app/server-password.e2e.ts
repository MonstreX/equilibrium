import { cpSync, existsSync, globSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { startStage, until } from "./harness";
import { CONNECT_MS, NODES } from "./server-window";

/**
 * A real server that takes a password: `ADE_TEST_PASSWORD_SERVER` is its address, `ADE_TEST_PASSWORD` the password. The
 * stand cannot check any, because its `sshd` has no administrator rights. The user there should be made for the test:
 * nothing is cleaned up.
 */
const address = process.env.ADE_TEST_PASSWORD_SERVER ?? "";
const password = process.env.ADE_TEST_PASSWORD ?? "";
// The app must get it from the window only.
delete process.env.ADE_TEST_PASSWORD;

describe.skipIf(!address || !password)("a server with a password", async () => {
  if (!address || !password) return;
  const own = mkdtempSync(join(tmpdir(), "ade-password-"));
  afterAll(() => rmSync(own, { recursive: true, force: true }));
  const config = join(own, "config");
  writeFileSync(config, `Host *\n  UserKnownHostsFile "${join(own, "known").replaceAll("\\", "/")}"\n`);
  process.env.ADE_SSH_CONFIG = config;
  const stage = await startStage("server-password", (home) => {
    if (existsSync(NODES)) cpSync(NODES, join(dirname(home), "machines"), { recursive: true });
  });
  const { page } = stage;
  const dialog = page.getByRole("dialog", { name: "Add a server" });
  const question = page.getByRole("dialog", { name: /^Connection to/ });
  const folder = page.getByRole("dialog", { name: /^Folder in/ });
  const answer = question.getByLabel("Password or phrase");
  const connect = () => dialog.getByRole("button", { name: "Connect", exact: true }).click();
  const say = async (text: string) => {
    await answer.fill(text);
    await page.keyboard.press("Enter");
  };
  let tab: Tab;

  it("asks for it also when the login was left to `ssh`, and gives up when the user does", async () => {
    await page.getByRole("button", { name: "Add project", exact: true }).click();
    await page.locator(".menu:popover-open").getByRole("button", { name: "Add a server…" }).click();
    await dialog.getByLabel("Address").fill(address);
    await connect();
    await question.getByRole("button", { name: "Trust it and connect" }).click({ timeout: 20_000 });
    await answer.waitFor({ timeout: 20_000 });
    await stage.shot("server-password");
    await page.keyboard.press("Escape");
    await dialog.getByText("Not connected").waitFor();
  }, 60_000);

  it("asks again after a wrong one, and sets the server up with the right one", async () => {
    await dialog.getByLabel("Login").selectOption("password");
    await connect();
    await answer.waitFor({ timeout: 20_000 });
    await say("wrong");
    await until("the next question", async () => (await answer.inputValue().catch(() => "wrong")) === "", 20_000);
    await say(password);
    await folder.waitFor({ timeout: CONNECT_MS });
    const field = folder.getByLabel("Path");
    await until("the home folder there", async () => (await field.inputValue()) !== "");
    await folder.getByRole("button", { name: "Add this folder" }).click();
    await stage.plus("Terminal");
    tab = await until("the terminal", async () => {
      const { tabs, activeProjectId } = await stage.call("getState");
      return tabs.find(({ kind, projectId }) => kind === "terminal" && projectId === activeProjectId);
    });
    await until("the prompt", async () => /[$#]\s*$/.test(await stage.output(tab)), 20_000);
    await stage.focusTerminal();
    await stage.type("echo there-$((20+3))");
    await until("the answer", async () => (await stage.output(tab)).includes("there-23"));
  }, 120_000);

  it("needs it again after a cut, says so, and comes back to the same terminal", async () => {
    await stage.type("pkill -KILL -f '[.]equilibrium/.*/relay.js'");
    const gone = page.locator(".machine-gone");
    await gone.getByText("The password is needed again").waitFor({ timeout: 30_000 });
    await stage.shot("server-password-again");
    await gone.getByRole("button", { name: "Connect" }).click();
    await answer.waitFor({ timeout: 20_000 });
    await say(password);
    await gone.waitFor({ state: "detached", timeout: 30_000 });
    await until("the same terminal", async () => (await stage.output(tab)).includes("there-23"));
  }, 90_000);

  it("keeps it nowhere", async () => {
    expect(JSON.stringify(await stage.call("getState"))).not.toContain(password);
    const files = globSync("**/*", { cwd: stage.dataDir }).map((file) => join(stage.dataDir, file));
    const small = files.filter((file) => {
      const facts = statSync(file, { throwIfNoEntry: false });
      return facts?.isFile() && facts.size < 5_000_000;
    });
    const read = (file: string) => {
      try {
        return readFileSync(file, "latin1");
      } catch {
        // The browser holds some of its own files.
        return "";
      }
    };
    expect(small.length).toBeGreaterThan(5);
    expect(small.filter((file) => read(file).includes(password))).toEqual([]);
    expect(stage.problems).toEqual([]);
  });
});
