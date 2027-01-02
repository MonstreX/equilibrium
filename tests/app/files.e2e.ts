import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { by, CMD, inLinux, isLinux, SHELL, startStage, until } from "./harness";

const stage = await startStage("files");
const { page, project, folder, linuxProject, linuxFolder } = stage;
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const panel = page.getByRole("complementary", { name: "Files and git" });
const text = () => page.locator(".file-view").innerText();
const onBranch = (name: string) => panel.getByRole("button", { name: `Branch: ${name}`, exact: true });
/** From the branch the project is on to another one. */
async function goTo(from: string, to: string): Promise<void> {
  await onBranch(from).click();
  await panel.getByRole("region", { name: "On this computer" }).getByRole("button", { name: to, exact: true }).click();
}

const env = {
  ...process.env,
  ...{ GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1" },
  ...{ GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@test" },
};
const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, env, stdio: "pipe" }).toString();
const write = (name: string, content: string) => writeFileSync(join(folder, name), content);

beforeAll(async () => {
  mkdirSync(join(folder, "src"));
  write(
    "src/main.ts",
    `${Array.from({ length: 80 }, (_, line) => `const line${line + 1} = ${line + 1};`).join("\n")}\n`,
  );
  write("notes.md", "# Notes\n");
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  git("add", ".");
  git("commit", "-q", "-m", "The first commit");
  git("branch", "other");
  await stage.call("setActiveProject", project.id);
});

it("shows the tree and opens a file with colours", async () => {
  await panel.getByRole("button", { name: "src" }).click();
  await panel.getByRole("button", { name: "main.ts" }).click();
  await until("the text", async () => (await text()).includes("const line80 = 80;"));
  await page.locator('.file-view__line span[style*="color"]').first().waitFor();
  await panel.getByRole("button", { name: "favicon.png" }).click();
  await page.locator(".file-view img").waitFor();
  await stage.shot("files");
});

it("marks changed files and shows the branch without being asked", async () => {
  await page.getByText("⎇ main").waitFor();
  write("notes.md", "# Notes\nchanged\n");
  git("add", "notes.md");
  await panel.getByRole("button", { name: /^notes\.md.*modified/ }).waitFor();
});

it("shows the state of the project under the central area", async () => {
  const bar = page.getByRole("region", { name: "Status bar" });
  await stage.call("openFile", project.id, "src/main.ts");
  await until("the file", async () =>
    by(/UTF-8\s*LF\s*TypeScript\s*Windows/, /UTF-8\s*LF\s*TypeScript\s*$/).test(await bar.innerText()),
  );
  await bar.getByRole("button", { name: "main" }).click();
  await onBranch("main").waitFor();
  // The bar lies under the central area only.
  const [line, main] = [await bar.boundingBox(), await page.locator("main").boundingBox()];
  assert(line && main);
  expect([line.x, line.width, line.y + line.height]).toEqual([main.x, main.width, main.y + main.height]);
  expect(line.height).toBeLessThan(30);
  await stage.shot("status-bar");
  await bar
    .locator(".status-bar__part")
    .filter({ has: page.locator(".icon--edit") })
    .click();
  await until("the diff", async () => (await text()).includes("changed"));
  await stage.call("updateSettings", { statusBar: false });
  await bar.waitFor({ state: "detached" });
  await stage.call("updateSettings", { statusBar: true });
  await bar.waitFor();
  await button("Files").click();
});

it("shows uncommitted changes and commits in one and two columns", async () => {
  await button("Git").click();
  await panel.getByRole("button", { name: /notes\.md/ }).click();
  await until("the change", async () => (await text()).includes("changed"));
  await button("Two columns").click();
  await page.locator(".patch__row").first().waitFor();
  await stage.shot("files-diff");
  await button("One column").click();
  await panel.getByRole("tab", { name: "Commits" }).click();
  await panel.getByRole("button", { name: /The first commit/ }).click();
  await panel.getByRole("region", { name: "The commit" }).getByRole("button", { name: "Show all" }).click();
  await until("the commit", async () => (await text()).includes("src/main.ts"));
});

it("changes the branch and shows why git refuses", async () => {
  await goTo("main", "other");
  await onBranch("other").waitFor();
  write("notes.md", "# Notes\nin other\n");
  git("commit", "-q", "-am", "Another commit");
  write("notes.md", "# Notes\nnot committed\n");
  await goTo("other", "main");
  await page.getByRole("alert").getByText("notes.md").waitFor();
  await button("Close message").click();
  await onBranch("other").waitFor();
});

it("shows a change made in a file that is open, and why git does not answer", async () => {
  await stage.call("openDiff", project.id, null, "notes.md");
  await until("the change", async () => (await text()).includes("not committed"));
  // For git the state stays the same: the file is changed.
  write("notes.md", "# Notes\nchanged once more\n");
  await until("the new change", async () => (await text()).includes("changed once more"));
  const config = join(folder, ".git", "config");
  const before = readFileSync(config);
  writeFileSync(config, "[broken\n");
  await panel.getByText(/bad config/).waitFor();
  // The branches are read from time to time: that must leave no message that somebody has to close.
  await page.waitForTimeout(6000);
  expect(await page.locator(".toast").count()).toBe(0);
  writeFileSync(config, before);
  await panel.getByRole("button", { name: /Another commit/ }).waitFor();
});

it("warns before the branch changes under a running program", async () => {
  git("checkout", "-q", "--", ".");
  const tab = await stage.openShell(project, SHELL);
  await stage.type("sleep 30");
  await until("the program runs", async () => (await stage.tabState(tab)) === "working");
  await goTo("other", "main");
  const question = page.getByRole("dialog", { name: /Switch to the branch/ });
  await question.getByRole("button", { name: "Cancel" }).click();
  await question.waitFor({ state: "detached" });
  assert.equal(git("branch", "--show-current").trim(), "other");
  await stage.call("closeTab", tab.id);
});

it("opens a file named in the output of a terminal", async () => {
  const tab = await stage.openShell(project, SHELL);
  await stage.showTab(tab);
  await stage.type(by("cls; 'src/main.ts:42:1 - error'", "clear; echo 'src/main.ts:42:1 - error'"));
  await until("the output", async () => /\nsrc\/main\.ts:42/.test(await stage.output(tab)));
  await page.waitForTimeout(300);
  const screen = await page.locator(".terminal-view:not([hidden]) .xterm-screen").boundingBox();
  assert(screen);
  await until("the file", async () => {
    // The first line of the screen, after its first letters.
    await page.mouse.move(screen.x + 40, screen.y + 8);
    await page.waitForTimeout(300);
    await page.mouse.click(screen.x + 42, screen.y + 8);
    return page.locator(".file-view__line--wanted").count();
  });
  expect(await page.locator(".file-view__line--wanted").innerText()).toContain("line42");
});

it("drops a file of the tree into a terminal and into a chat", async () => {
  await button("Files").click();
  // The open folder is read again, and the files below it move down when it appears.
  await panel.getByRole("button", { name: "main.ts" }).waitFor();
  const file = panel.getByRole("button", { name: /^notes\.md/ });
  const tab = await stage.openShell(project, CMD);
  await file.dragTo(page.locator(".terminal-view:not([hidden])"));
  const shown = async () => (isLinux ? (await stage.field()).inputValue() : stage.output(tab));
  await until("the path", async () =>
    (await shown()).includes(by(`"${join(folder, "notes.md")}"`, `'${join(folder, "notes.md")}'`)),
  );
  await stage.call("openChat", project.id, {});
  await file.dragTo(page.locator(".composer"));
  await until("the mention", async () => (await page.locator(".composer__text").inputValue()) === "@notes.md ");
});

it("moves the panels to any place and hides them there", async () => {
  const order = () =>
    page.locator(".workspace > [data-sort-id]").evaluateAll((parts) =>
      parts
        .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
        .map((part) => (part as HTMLElement).dataset.sortId)
        .join(" "),
    );
  /** Takes a panel by its header. */
  const move = async (header: string, x: number, expected: string) => {
    const box = await page.locator(header).boundingBox();
    assert(box);
    await page.mouse.move(box.x + box.width / 2, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 6, { steps: 8 });
    await page.mouse.up();
    await until(expected, async () => (await order()) === expected);
    await until("the end", async () => (await page.locator("[data-sorting], [data-sort]").count()) === 0);
  };
  assert.equal(await order(), "projects main files");
  // An element that is moved in the document would lose this mark of its state.
  await page.locator("[data-sort-id=main] .workspace__content").evaluate((area) => area.setAttribute("data-kept", ""));
  await move(".side-panel__header", 350, "projects files main");
  await stage.shot("panels-left");
  // The handle is on the side of the work area.
  const width = async () => (await panel.boundingBox())?.width ?? 0;
  const before = await width();
  const handle = await page.locator(".side-panel .resizer").boundingBox();
  assert(handle);
  await page.mouse.move(handle.x + 3, 300);
  await page.mouse.down();
  await page.mouse.move(handle.x + 43, 300, { steps: 4 });
  await page.mouse.up();
  await until("the wider panel", async () => Math.abs((await width()) - before - 40) <= 2);
  await move(".sidebar__header", 450, "files projects main");
  // The buttons of the panels keep their places in the toolbar.
  await button("Hide files").click();
  await button("Hide projects").click();
  await panel.waitFor({ state: "detached" });
  const shows = await page.getByRole("button", { name: /^Show (files|projects)$/ }).all();
  expect(await Promise.all(shows.map((one) => one.getAttribute("aria-label")))).toEqual([
    "Show projects",
    "Show files",
  ]);
  await button("Show projects").click();
  // The hidden one keeps its place at the edge.
  await move(".sidebar__header", 5000, "main projects");
  await button("Show files").click();
  await until("the files at their place", async () => (await order()) === "files main projects");
  await stage.call("updateSettings", { arrangement: "main-projects-files", rightWidth: before });
  await until("both on the right", async () => (await order()) === "main projects files");
  await stage.shot("panels-right");
  await page.locator("[data-kept]").waitFor();
  await stage.call("updateSettings", { arrangement: "projects-main-files" });
});

it("works with a repository in Linux, also behind links", async () => {
  const name = "-c user.name=Test -c user.email=t@test";
  inLinux(
    `cd ${linuxFolder} && git init -q -b trunk && echo one > a.txt && git add . && git ${name} commit -q -m "In WSL"`,
  );
  inLinux(`echo two >> ${linuxFolder}/a.txt`);
  // Windows itself cannot follow these.
  inLinux(`cd ${linuxFolder} && mkdir real && echo behind > real/b.txt && echo direct > real/c.txt`);
  inLinux(`cd ${linuxFolder} && ln -s real linked && ln -s real/c.txt link.txt`);
  await stage.call("setActiveProject", linuxProject.id);
  await button("Refresh files").click();
  await page.getByText("⎇ trunk").waitFor();
  await panel.getByRole("button", { name: /^a\.txt.*modified/ }).click();
  await until("the text", async () => (await text()).includes("two"));
  await panel.getByRole("button", { name: /^link\.txt/ }).click();
  await until("the text behind the link", async () => (await text()).includes("direct"));
  await panel.getByRole("button", { name: /^linked/ }).click();
  await panel.getByRole("button", { name: /^b\.txt/ }).click();
  await until("the text in the folder behind the link", async () => (await text()).includes("behind"));
  await button("Git").click();
  await panel.getByRole("button", { name: /In WSL/ }).waitFor();
  inLinux(`cd ${linuxFolder} && git checkout -q -b fresh`);
  await onBranch("fresh").waitFor();
});

it("reports no defects of the page", () => {
  assert.deepEqual(stage.problems, []);
});
