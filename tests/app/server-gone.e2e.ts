import { describe, expect, it } from "vitest";
import type { Project, Tab } from "../../src/shared/types";
import { until } from "./harness";
import { ServerWindow } from "./server-window";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

/** A connection that breaks, an app that is closed, and a server that is not wanted any more. */
describe.skipIf(whyNoStand())("a server that is not always there", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-gone");
  const { stand, stage, gone } = server;
  const { page } = stage;
  const path = `${stand.home}/work`;
  onServer(`mkdir ${path}; echo hello > ${path}/a.txt`);
  let project: Project;
  let tab: Tab;

  it("keeps its tabs on the screen without a connection, and the same terminal when it is back", async () => {
    project = await server.addProject(path);
    tab = await server.terminal(project);
    await stage.type("(sleep 5; echo later-$((1+1))) &");
    await until("the command runs", async () => (await stage.output(tab)).includes("[1]"));
    const core = server.corePid();
    const command = page.locator(".terminal-view--current:not([hidden]) .command-field__text");
    await command.fill("half a command");
    await server.cut();
    await server.parted.getByText("Agents and programs there go on working.").waitFor();
    expect(await server.card("work").getAttribute("class")).toContain("project--gone");
    // What was there can be read, and nothing can be done in it.
    expect(await command.inputValue()).toBe("half a command");
    expect(await gone.count()).toBe(0);
    await stage.shot("server-gone");
    // The tab is on the server, so a call for it must not come to this computer.
    await expect(stage.call("termWrite", tab.id, "x")).rejects.toThrow("is not connected");
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await server.comeBack();
    expect(server.corePid()).toBe(core);
    await page.locator(".terminal-view--current:not([hidden])").waitFor();
    // What was typed and what was printed meanwhile is there, too.
    await until("the command", async () => (await command.inputValue()) === "half a command");
    await command.fill("");
    await until("the end of the command", async () => {
      const { data } = await stage.call("termAttach", tab.id, { cols: 80, rows: 24 });
      return data.includes("later-2");
    });
  }, 120_000);

  it("keeps what the user types into a file while nothing arrives any more", async () => {
    await page.locator(".side-panel").getByText("a.txt").click();
    const view = page.locator(".file-view");
    await view.getByRole("button", { name: "Edit", exact: true }).click();
    const field = view.locator("textarea");
    await field.fill("arrives");
    const [file] = (await stage.call("getState")).tabs.filter(({ kind }) => kind === "file");
    const draft = async () => (await stage.call("readDraft", file?.id ?? ""))?.text;
    await until("the first text", async () => (await draft()) === "arrives");
    stand.line.freeze();
    await field.fill("typed into the silence");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    stand.line.isDown = true;
    stand.line.cut();
    stand.line.thaw();
    await server.parted.waitFor();
    await server.comeBack();
    expect(await field.inputValue()).toBe("typed into the silence");
    await until("the same text there", async () => (await draft()) === "typed into the silence");
    await field.press("Control+S");
    await until("the file", async () => onServer(`cat ${path}/a.txt`) === "typed into the silence");
    onServer(`echo hello > ${path}/a.txt`);
    await stage.showTab(tab);
  }, 90_000);

  it("is joined by itself at the next start of the app, with its work going on meanwhile", async () => {
    const core = server.corePid();
    await stage.call("termWrite", tab.id, `sleep 3; echo done > ${path}/meanwhile\r`);
    await stage.app.close();
    await until(
      "the work without the app",
      async () => onServer(`cat ${path}/meanwhile 2>/dev/null || true`) === "done",
    );
    await stage.start();
    await server.online();
    expect(server.corePid()).toBe(core);
    await until("the tab", async () => (await stage.call("getState")).tabs.some(({ id }) => id === tab.id));
    await stage.page.locator(".terminal-view--current:not([hidden])").waitFor();
  }, 90_000);

  it("ends its work with the app if it shall", async () => {
    const pid = server.corePid();
    await stage.call("updateSettings", { machinesStop: true });
    await stage.app.close();
    expect(onServer(`kill -0 ${pid} 2>/dev/null && echo runs || echo gone`)).toBe("gone");
    await stage.start();
    await server.online();
  }, 90_000);

  it("is left alone when the user wants it, and its projects can go or rest without it", async () => {
    const other = await server.addProject(onServer(`mkdir ${stand.home}/other; echo ${stand.home}/other`));
    const choose = async (name: string, entry: string) => {
      await stage.page.getByRole("button", { name: `Actions for the project ${name}` }).click();
      await stage.page.locator(".menu:popover-open").getByRole("button", { name: entry }).click();
    };
    const agree = async (title: string) => {
      const asked = stage.page.getByRole("dialog", { name: title });
      await asked.getByText("The server is not connected.").waitFor();
      await asked.locator(".button--main, .button--danger").last().click();
    };
    const inactive = async () =>
      (await stage.call("getState")).projects
        .filter(({ env }) => env.startsWith("ssh:"))
        .map((one) => [one.id, one.inactive]);
    await server.cut();
    await stage.shot("server-stop-trying");
    await server.parted.getByRole("button", { name: "Stop trying" }).click();
    await server.gone.getByText("Not connected", { exact: true }).waitFor();
    await choose("work", "Name and icon…");
    const looks = stage.page.getByRole("dialog");
    await looks.getByLabel("Name", { exact: true }).fill("workshop");
    await looks.getByRole("button", { name: "Save" }).click();
    await server.card("workshop").waitFor();
    await stage.page.getByRole("button", { name: "Actions for the project workshop" }).click();
    await stage.page.locator(".menu:popover-open").getByText("Connect the server").waitFor();
    await stage.shot("server-menu-away");
    await stage.page.keyboard.press("Escape");
    await choose("other", "Remove from the list…");
    await agree("Remove “other” from the list?");
    await server.card("other").waitFor({ state: "detached" });
    await choose("workshop", "Make inactive");
    await agree("Make “workshop” inactive?");
    await server.card("workshop").waitFor({ state: "detached" });
    await stage.app.close();
    await stage.start();
    expect(await inactive()).toEqual([[project.id, true]]);
    stand.line.isDown = false;
    await stage.page.getByRole("button", { name: "Inactive" }).click();
    await stage.page.getByRole("button", { name: "Make workshop active" }).click();
    await server.gone.getByText("Not connected", { exact: true }).waitFor();
    expect(await stage.call("machineStates")).toEqual([]);
    await stage.shot("server-left-alone");
    await server.gone.getByRole("button", { name: "Connect", exact: true }).click();
    await server.online();
    // The server hears only now that the project has gone.
    const there = () => onServer(`cat ${server.data()}/state.json`);
    await until("the list there", async () => !there().includes(other.id) && there().includes("workshop"));
    expect(await inactive()).toEqual([[project.id, undefined]]);
    // It is left alone as easily as it is connected.
    await choose("workshop", "Disconnect the server");
    await server.gone.getByText("Not connected", { exact: true }).waitFor();
    await choose("workshop", "Connect the server");
    await server.gone.waitFor({ state: "detached", timeout: 30_000 });
    await until("the tab", async () => (await stage.call("getState")).tabs.some(({ id }) => id === tab.id));
  }, 120_000);

  it("goes from the list with its projects, and nothing is deleted there", async () => {
    await stage.page.keyboard.press("Control+Comma");
    const dialog = stage.page.getByRole("dialog", { name: "Settings" });
    await dialog.getByRole("button", { name: "Servers", exact: true }).click();
    await dialog.getByRole("button", { name: `Remove: ${SshStand.NAME}` }).click();
    const asked = stage.page.getByRole("dialog", { name: /Remove the server/ });
    await asked.getByText("Its projects leave the list: 1.").waitFor();
    await asked.getByRole("button", { name: "Remove", exact: true }).click();
    await until("the list", async () => (await stage.call("getState")).projects.every(({ id }) => id !== project.id));
    expect(onServer(`cat ${path}/a.txt`)).toBe("hello");
    expect(stage.problems).toEqual([]);
  });
});
