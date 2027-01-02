import { describe, expect, it } from "vitest";
import type { Project, Tab } from "../../src/shared/types";
import { SHELL, saying, until } from "./harness";
import { ServerWindow } from "./server-window";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

/** Terminals, files and changes of projects on a server, over a line as slow as one to another part of the world. */
describe.skipIf(whyNoStand())("work on a server", async () => {
  if (whyNoStand()) return;
  const server = await ServerWindow.start("server-work");
  const { stand, stage } = server;
  const { page } = stage;
  const path = `${stand.home}/мой проект`;
  onServer(`mkdir '${path}' ${stand.home}/second; echo hello > '${path}/a.txt'`);
  let project: Project;
  let tab: Tab;
  const panel = page.locator(".side-panel");

  it("opens a folder there, and offers only what works there", async () => {
    project = await server.addProject(path);
    stand.line.delay = 75;
    await server.card("мой проект").last().getByText(SshStand.NAME).waitFor();
    expect(await page.locator(".status-bar").innerText()).toContain(SshStand.NAME);
    const offered = page.locator(".empty-project");
    await offered.getByRole("button", { name: "Terminal", exact: true }).waitFor();
    await offered.getByRole("button", { name: "Session with an agent…" }).waitFor();
    await offered.getByRole("button", { name: "Browser" }).waitFor();
    await panel.getByText("a.txt").waitFor();
    await stage.shot("server-project");
  }, 120_000);

  it("runs terminals with every alphabet, their size and a split", async () => {
    // Many servers name no language at all, and neither does this one.
    expect((await stand.ssh('echo "[$LANG$LC_ALL$LC_CTYPE]"')).stdout.trim()).toBe("[]");
    tab = await server.terminal(project);
    await stage.type("echo ответ-$((20+3)) $LANG; pwd; stty size");
    await until("the answer", async () => (await stage.output(tab)).includes("ответ-23 C.UTF-8"));
    await until("the folder", async () => (await stage.output(tab)).includes(path));
    const [, rows = 0, columns = 0] = (await stage.output(tab)).match(/^(\d+) (\d+)\s*$/m)?.map(Number) ?? [];
    expect(rows).toBeGreaterThan(5);
    expect(columns).toBeGreaterThan(40);
    await page.getByRole("button", { name: "Split right" }).click();
    const pane = await until("the pane", async () =>
      (await stage.call("getState")).tabs.find((one) => one.kind === "terminal" && one.paneOf === tab.id),
    );
    await until("its prompt", async () => /[$#]\s*$/.test(await stage.output(pane)), 20_000);
    await stage.focusTerminal();
    await stage.type("stty size; echo second-$((3+4))");
    await until("the answer of the pane", async () => (await stage.output(pane)).includes("second-7"));
    const [, , narrow = 0] = (await stage.output(pane)).match(/^(\d+) (\d+)\s*$/m)?.map(Number) ?? [];
    expect(narrow).toBeLessThan(columns);
    await stage.call("closePane", pane.id);
  }, 60_000);

  it("gets a picture that is dropped into a terminal, and says that other files are out of reach", async () => {
    await stage.showTab(tab);
    await stage.field();
    const drop = (name: string, type: string) =>
      page.evaluate(
        ([file, kind]) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(new File(["x"], file, { type: kind }));
          const target = document.querySelector(".terminal-view--current:not([hidden]) .xterm-screen");
          target?.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
        },
        [name, type],
      );
    await drop("a.png", "image/png");
    const field = await stage.field();
    const saved = await until("the path", async () => (await field.inputValue()).trim());
    expect(onServer(`cat ${saved}`)).toBe("x");
    await field.fill("");
    await expect(stage.call("translatePaths", tab.id, ["C:\\a.txt"])).rejects.toThrow("Copy the file to the server");
  }, 60_000);

  it("does not let a program there write into the clipboard", async () => {
    // The real clipboard stays as it is.
    await stage.app.evaluate(({ clipboard }) => {
      const written: string[] = [];
      Object.assign(globalThis, { written, writeText: clipboard.writeText });
      const instead = async (text: string) => void written.push(text);
      clipboard.writeText = instead;
      if (clipboard.writeText !== instead) throw new Error("The clipboard cannot be replaced");
    });
    const written = () => stage.app.evaluate(() => (globalThis as unknown as { written: string[] }).written);
    await stage.showTab(tab);
    await stage.type("printf '\\e]52;c;%s\\a' $(printf stolen | base64); echo sent-$((40+2))");
    await until("the program", async () => (await stage.output(tab)).includes("sent-42"));
    await page.waitForTimeout(500);
    await stage.call("clipboardWrite", "by the user");
    expect(await written()).toEqual(["by the user"]);
    await stage.app.evaluate(({ clipboard }) => {
      clipboard.writeText = (globalThis as unknown as { writeText: typeof clipboard.writeText }).writeText;
    });
  }, 60_000);

  it("shows its files, and changes them", async () => {
    await stage.showTab(tab);
    await stage.type("echo $((40+2)) > 'ещё один.txt'");
    await panel.getByText("ещё один.txt").waitFor();
    await panel.getByText("a.txt").click();
    const view = page.locator(".file-view");
    await view.getByText("hello").waitFor();
    expect(await view.getByRole("button", { name: "Open in editor" }).count()).toBe(0);
    await view.getByRole("button", { name: "Edit", exact: true }).click();
    await view.locator("textarea").click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("changed here");
    await page.keyboard.press("Control+S");
    await until("the saved file", async () => onServer(`cat '${path}/a.txt'`).startsWith("changed here"));
    // The programs of this computer would look for the file here.
    await expect(stage.call("openInEditor", project.id, "a.txt")).rejects.toThrow("programs of this computer");
    await expect(stage.call("revealFile", project.id, "a.txt")).rejects.toThrow("programs of this computer");
    await stage.shot("server-file");
  }, 60_000);

  it("shows the changes of its repository", async () => {
    onServer(
      `cd '${path}' && git init -q -b main . && git -c user.name=a -c user.email=a@b.c commit -q --allow-empty -m first`,
    );
    await stage.showTab(tab);
    await stage.type("git status");
    await page.locator(".status-bar").getByText("main").waitFor({ timeout: 20_000 });
    await until("the changes", async () => (await stage.call("gitStatus", project.id)).changes.length === 2, 20_000);
  }, 60_000);

  it("commits there, pushes, goes to another branch and brings it back in", async () => {
    onServer(`git init -q --bare -b main ${stand.home}/all.git && cd '${path}' && git remote add origin ${stand.home}/all.git &&
git config user.name a && git config user.email a@b.c`);
    const there = (command: string) => onServer(`cd '${path}' && git ${command}`).trim();
    await stage.call("gitStage", project.id, ["a.txt"], true);
    await stage.call("gitCommit", project.id, "Второй 'коммит'");
    expect(there("log -1 --format=%s")).toBe("Второй 'коммит'");
    const { remote, branch, hash } = await stage.call("gitToPush", project.id);
    await stage.call("gitPush", project.id, { remote, branch, hash });
    expect(onServer(`git -C ${stand.home}/all.git rev-parse main`).trim()).toBe(hash);
    await stage.call("gitNewBranch", project.id, "side");
    await stage.call("gitStage", project.id, ["ещё один.txt"], true);
    await stage.call("gitCommit", project.id, "on the side");
    expect(await stage.call("gitToPull", project.id)).toMatchObject({ base: "main", total: 1, unsent: 1 });
    await stage.call("gitCheckout", project.id, "main");
    expect(await stage.call("gitMerge", project.id, "side")).toBe("merged");
    expect(there("status --porcelain")).toBe("");
  }, 60_000);

  it("keeps a second project there and those of this computer apart", async () => {
    const second = await server.addProject(`${stand.home}/second`);
    const own = await server.terminal(second);
    await stage.type("pwd; echo only-$((1+1))");
    await until("the second one", async () => (await stage.output(own)).includes("only-2"));
    expect(await stage.output(own)).toContain(`${stand.home}/second`);
    expect(await stage.output(tab)).not.toContain("only-2");
    const here = await stage.openShell(stage.project, SHELL);
    await stage.showTab(here);
    await stage.type(saying("he", "re"));
    await until("this computer", async () => /^here/m.test(await stage.output(here)));
    const { projects } = await stage.call("getState");
    expect(projects.map(({ env }) => env.startsWith("ssh:"))).toEqual([false, false, true, true]);
    // What needs a program of this computer never opens the file of the same name here instead.
    await expect(stage.call("openInEditor", project.id, "a.txt")).rejects.toThrow("do not reach the files of a server");
  }, 60_000);

  it("has made no defect in the page", () => {
    expect(stage.problems).toEqual([]);
  });
});
