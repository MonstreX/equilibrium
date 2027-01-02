import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SHELL, startStage, until } from "./harness";

/** Branches, Fetch, Pull and Push in the window. The server is a bare repository in a folder. */
const stage = await startStage("git-panel");
const { page, project, folder } = stage;
const root = mkdtempSync(join(tmpdir(), "ade-git-panel-"));
const other = join(root, "other");
const env = {
  ...process.env,
  ...{ GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1" },
  ...{ GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@test" },
};
const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env, stdio: "pipe" }).toString().trim();
const git = (...args: string[]) => gitIn(folder, ...args);
const commit = (cwd: string, text: string) => gitIn(cwd, "commit", "-q", "--allow-empty", "-m", text);

const panel = page.getByRole("complementary", { name: "Files and git" });
const button = (name: string) => panel.getByRole("button", { name, exact: true });
const onBranch = (name: string) => button(`Branch: ${name}`);
const field = panel.getByRole("searchbox", { name: "Find a branch" });
const notice = (text: string) => page.getByRole("status").getByText(text).first();

beforeAll(async () => {
  git("init", "-q", "-b", "main");
  // The app itself makes commits here.
  git("config", "user.name", "Test");
  git("config", "user.email", "t@test");
  git("config", "core.autocrlf", "false");
  commit(folder, "The first commit");
  gitIn(root, "init", "-q", "--bare", "-b", "main", "all.git");
  git("remote", "add", "origin", join(root, "all.git"));
  git("push", "-q", "-u", "origin", "main");
  gitIn(root, "clone", "-q", "all.git", "other");
  gitIn(other, "switch", "-q", "-c", "theirs/one");
  commit(other, "On the branch of somebody else");
  gitIn(other, "push", "-q", "-u", "origin", "theirs/one");
  gitIn(other, "switch", "-q", "main");
  for (const name of ["fix/login", "fix/scroll", "feature/git/panel"]) git("branch", name);
  await stage.call("setActiveProject", project.id);
  await page.getByRole("button", { name: "Git", exact: true }).first().click();
});
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

it("shows the branches as a tree, and finds one by a part of its name with the keys alone", async () => {
  await onBranch("main").click();
  const here = panel.getByRole("region", { name: "On this computer" });
  await here.getByRole("button", { name: "fix", exact: true }).waitFor();
  await here.getByRole("button", { name: "feature/git", exact: true }).waitFor();
  expect(await here.getByRole("button", { name: "main", exact: true }).getAttribute("aria-current")).toBe("true");
  await panel.getByRole("region", { name: "On the server (origin)" }).waitFor();
  await stage.shot("git-branches");
  // A folder closes and opens with the arrows.
  await here.getByRole("button", { name: "fix", exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await here.getByRole("button", { name: "login", exact: true }).waitFor({ state: "detached" });
  await page.keyboard.press("ArrowRight");
  await here.getByRole("button", { name: "login", exact: true }).waitFor();
  await field.fill("scr");
  await here.getByRole("button", { name: "login", exact: true }).waitFor({ state: "detached" });
  await field.press("Enter");
  await onBranch("fix/scroll").waitFor();
  expect(git("branch", "--show-current")).toBe("fix/scroll");
});

it("learns with Fetch of a branch of the server and takes it over", async () => {
  await button("Fetch").click();
  await notice("The server has answered").waitFor();
  await onBranch("fix/scroll").click();
  const there = panel.getByRole("region", { name: "On the server (origin)" });
  await there.getByRole("button", { name: "one", exact: true }).click();
  await onBranch("theirs/one").waitFor();
  expect(git("rev-parse", "--abbrev-ref", "@{upstream}")).toBe("origin/theirs/one");
});

it("begins a new branch with the name that was not found, and says what is wrong with a name", async () => {
  await onBranch("theirs/one").click();
  await field.fill("my branch");
  await panel.getByText("No such branch").waitFor();
  await button("New branch…").click();
  const dialog = page.getByRole("dialog", { name: "New branch" });
  const name = dialog.getByRole("textbox", { name: "Name of the branch" });
  expect(await name.inputValue()).toBe("my branch");
  await name.press("Enter");
  await dialog.getByText("“my branch” cannot be the name of a branch.").waitFor();
  await name.fill("my/branch");
  await dialog.getByRole("button", { name: "Create" }).click();
  await dialog.waitFor({ state: "detached" });
  await onBranch("my/branch").waitFor();
  await until("a reason", async () => (await button("Pull").getAttribute("title"))?.includes("does not follow"));
  expect(await button("Pull").isDisabled()).toBe(true);
});

it("shows the commits before a Push, sends them, and can be stopped", async () => {
  commit(folder, "Mine, the first");
  commit(folder, "Mine, the second");
  const hook = join(folder, ".git", "hooks", "pre-push");
  writeFileSync(hook, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
  await button("Push").click();
  const dialog = page.getByRole("dialog", { name: "Push to origin/my/branch" });
  await dialog.getByText("Commits that go to the server: 2").waitFor();
  await dialog.getByText("Mine, the first").waitFor();
  await stage.shot("git-push");
  await dialog.getByRole("button", { name: "Push" }).click();
  await dialog.waitFor({ state: "detached" });
  await panel.getByText("Push is running").waitFor();
  await button("Stop").click();
  await button("Push").waitFor();
  expect(await page.getByRole("alert").innerText()).toBe("");
  expect(git("ls-remote", "origin", "refs/heads/my/branch")).toBe("");
  rmSync(hook);
  await button("Push").click();
  await dialog.getByRole("button", { name: "Push" }).click();
  await notice("Sent to origin/my/branch").waitFor();
  expect(git("ls-remote", "origin", "refs/heads/my/branch")).toContain(git("rev-parse", "HEAD"));
  await button("Push").click();
  await dialog.getByText("The server has all commits of this branch.").waitFor();
  expect(await dialog.getByRole("button", { name: "Push" }).isDisabled()).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

it("asks before a Pull under a running program, and tells what has come", async () => {
  git("switch", "-q", "main");
  commit(other, "News");
  gitIn(other, "push", "-q");
  git("fetch", "-q");
  await onBranch("main").waitFor();
  await until("the number", async () => (await button("Pull").innerText()).trim() === "1");
  const tab = await stage.openShell(project, SHELL);
  await stage.type("sleep 30");
  await until("the program runs", async () => (await stage.tabState(tab)) === "working");
  await button("Pull").click();
  const question = page.getByRole("dialog", { name: "Pull now?" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await question.waitFor({ state: "detached" });
  expect(git("log", "-1", "--format=%s")).toBe("The first commit");
  await button("Pull").click();
  await question.getByRole("button", { name: "Pull" }).click();
  await notice("Commits that have come: 1").waitFor();
  await panel.getByRole("tab", { name: "Commits" }).click();
  await panel.getByRole("button", { name: /News/ }).waitFor();
  await stage.call("closeTab", tab.id);
});

const tick = (name: string) => panel.getByRole("checkbox", { name, exact: true });
const message = panel.getByRole("textbox", { name: "What is done" });
const put = (name: string, text: string) => writeFileSync(join(folder, name), text);

it("takes the ticked files into a commit, and keeps the message until it is made", async () => {
  await panel.getByRole("tab", { name: /Changes/ }).click();
  mkdirSync(join(folder, "src/deep"), { recursive: true });
  for (const name of ["src/deep/one.ts", "src/deep/two.ts", "notes.md"]) put(name, "one\n");
  await tick("src/deep/").waitFor();
  expect(await button("Commit").isDisabled()).toBe(true);
  await tick("src/deep/one.ts").click();
  await until("half of the folder", () => tick("src/deep/").evaluate((box) => (box as HTMLInputElement).indeterminate));
  await tick("src/deep/").click();
  await panel.getByText(/In the commit: 2 of/).waitFor();
  await until("both", async () => git("diff", "--cached", "--name-only") === "src/deep/one.ts\nsrc/deep/two.ts");
  await message.fill("Two files\n\n#1 is a line");
  await stage.shot("git-changes");
  // A hook refuses: everything stays, and all it says is shown.
  const hook = join(folder, ".git", "hooks", "pre-commit");
  writeFileSync(hook, "#!/bin/sh\necho first reason >&2\necho second reason >&2\nexit 1\n", { mode: 0o755 });
  await message.press("Control+Enter");
  await page
    .getByRole("alert")
    .getByText(/first reason\s+second reason/)
    .waitFor();
  await page.getByRole("button", { name: "Close message" }).click();
  expect(await message.inputValue()).toBe("Two files\n\n#1 is a line");
  rmSync(hook);
  await message.press("Control+Enter");
  await until("the commit", async () => git("log", "-1", "--format=%B") === "Two files\n\n#1 is a line");
  await until("an empty field", async () => (await message.inputValue()) === "");
  await tick("src/deep/").waitFor({ state: "detached" });
});

it("amends the last commit, and follows what an agent commits meanwhile", async () => {
  const amend = panel.getByRole("checkbox", { name: "Amend the last commit" });
  await until("it can be amended", () => amend.isEnabled());
  await amend.click();
  expect(await message.inputValue()).toBe("Two files\n\n#1 is a line");
  await message.fill("Better words");
  await button("Commit").click();
  await until("the new words", async () => git("log", "-1", "--format=%s") === "Better words");
  await message.fill("Typed before");
  git("add", "notes.md");
  git("commit", "-q", "-m", "By an agent");
  await tick("notes.md").waitFor({ state: "detached" });
  expect(await message.inputValue()).toBe("Typed before");
});

it("goes on to the Push with the new commit, and shows the files as a list", async () => {
  put("last.md", "one\n");
  await tick("last.md").click();
  await button("Commit and Push").click();
  const dialog = page.getByRole("dialog", { name: "Push to origin/main" });
  await dialog.getByText("Typed before").waitFor();
  await dialog.getByRole("button", { name: "Push" }).click();
  await notice("Sent to origin/main").waitFor();
  const amend = panel.getByRole("checkbox", { name: "Amend the last commit" });
  await until("it cannot be amended", () => amend.isDisabled());
  put("src/deep/one.ts", "two\n");
  await tick("src/deep/").waitFor();
  await button("Show as a list").click();
  await panel.getByRole("button", { name: /^one\.ts.*modified.*src\/deep/ }).waitFor();
  expect(await tick("src/deep/").count()).toBe(0);
  await button("Show as a tree").click();
  await tick("src/deep/").waitFor();
});

it("shows the lines of the branches, finds a commit, and begins a branch at it", async () => {
  await panel.getByRole("tab", { name: "Commits" }).click();
  const rows = panel.locator(".commit-row");
  await rows.filter({ hasText: "Typed before" }).waitFor();
  const before = await rows.count();
  await button("Commits of all branches").click();
  await rows.filter({ hasText: "On the branch of somebody else" }).waitFor();
  expect(await rows.count()).toBeGreaterThan(before);
  await until("two lanes", async () => (await panel.locator(".graph__lane--1").count()) > 0);
  await stage.shot("git-commits");
  // A branch that is begun elsewhere comes by itself.
  git("branch", "elsewhere");
  await rows.getByText("+1").or(rows.getByText("elsewhere")).first().waitFor();
  const search = panel.getByRole("searchbox", { name: "Text, author or number" });
  await search.fill("better");
  await until("one commit", async () => (await rows.count()) === 1);
  await rows.first().click();
  const details = panel.getByRole("region", { name: "The commit" });
  await details.getByText("Better words").waitFor();
  await details.getByRole("button", { name: /^one\.ts/ }).click();
  await until("the file in this commit", async () =>
    (await page.locator(".file-view").innerText()).includes("src/deep/one.ts"),
  );
  await stage.shot("git-commit");
  await rows.first().click({ button: "right" });
  await panel.getByRole("button", { name: "New branch from here…" }).click();
  const dialog = page.getByRole("dialog", { name: "New branch" });
  await dialog.getByText("It begins at the commit “Better words”").waitFor();
  await dialog.getByRole("textbox", { name: "Name of the branch" }).fill("from-there");
  await dialog.getByRole("button", { name: "Create" }).click();
  // The changed file is another one in the commit the project is at: git refuses, if something would be lost.
  await onBranch("from-there").waitFor();
  expect(git("log", "-1", "--format=%s")).toBe("Better words");
});

const more = async (name: string) => {
  await button("More actions").click();
  await panel.getByRole("button", { name, exact: true }).click();
};

it("lays changes aside and puts them back", async () => {
  await panel.getByRole("tab", { name: /Changes/ }).click();
  put("aside.md", "one\n");
  await tick("aside.md").waitFor();
  await more("Stash…");
  const dialog = page.getByRole("dialog", { name: "Lay the changes aside (Stash)" });
  await dialog.getByRole("button", { name: "Stash", exact: true }).click();
  await tick("aside.md").waitFor({ state: "detached" });
  await button("More actions").click();
  const pop = panel.getByRole("button", { name: "Stash pop", exact: true });
  await pop.waitFor();
  await stage.shot("git-more");
  await pop.click();
  await tick("aside.md").waitFor();
});

it("undoes the last commit and gives its message back", async () => {
  git("add", ".");
  git("commit", "-q", "-m", "Made too early");
  await tick("aside.md").waitFor({ state: "detached" });
  await message.fill("");
  await more("Undo last commit");
  await until("the message", async () => (await message.inputValue()) === "Made too early");
  await until("its file is ticked", () => tick("aside.md").isChecked());
  await button("Commit").click();
  await tick("aside.md").waitFor({ state: "detached" });
});

it("merges a branch, shows the conflicts, and ends with a commit", async () => {
  git("switch", "-q", "-c", "left");
  put("both.md", "left\n");
  git("add", ".");
  git("commit", "-q", "-m", "Left");
  git("switch", "-q", "from-there");
  put("both.md", "right\n");
  git("add", ".");
  git("commit", "-q", "-m", "Right");
  await onBranch("from-there").waitFor();
  const begin = async () => {
    await more("Merge…");
    const dialog = page.getByRole("dialog", { name: "Merge into from-there" });
    await dialog.getByRole("searchbox").fill("left");
    // It was begun outside of the app, which looks for such ones from time to time.
    await dialog.getByRole("button", { name: "left", exact: true }).waitFor();
    await dialog.getByRole("searchbox").press("Enter");
    await dialog.getByRole("button", { name: "Merge", exact: true }).click();
    await panel.getByText("Merge with conflicts. Files to solve: 1").waitFor();
  };
  await begin();
  await panel.getByRole("button", { name: "Abort merge" }).click();
  await page.getByRole("dialog", { name: "Abort the merge?" }).getByRole("button", { name: "Abort merge" }).click();
  await panel.getByText(/Merge with conflicts/).waitFor({ state: "detached" });
  await begin();
  await stage.shot("git-merge");
  expect(await button("Commit").isDisabled()).toBe(true);
  put("both.md", "both\n");
  await tick("both.md").click();
  await page
    .getByRole("dialog", { name: /Is the conflict in/ })
    .getByRole("button", { name: "It is solved" })
    .click();
  await panel.getByText("The merge is ready. It ends with a commit.").waitFor();
  await button("Commit").click();
  await until("the merge", async () => git("log", "-1", "--format=%B") === "Merge branch 'left' into from-there");
});

it("switches the buttons off without a server, and says why", async () => {
  git("remote", "remove", "origin");
  for (const name of ["Fetch", "Pull", "Push"]) {
    await until(`${name} is off`, async () => button(name).isDisabled());
    expect(await button(name).getAttribute("title")).toContain("knows no server");
  }
});
