import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startStage, until } from "./harness";

/** The window of a pull request. The server is a folder that is called GitHub, and `gh` is a stand-in. */
const root = mkdtempSync(join(tmpdir(), "ade-git-pull-"));
const answers = join(root, "gh");
mkdirSync(answers);
process.env.FAKE_GH = answers;
const stage = await startStage("git-pull", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project, folder } = stage;
const env = { ...process.env, GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1" };
const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env, stdio: "pipe" }).toString().trim();
const git = (...args: string[]) => gitIn(folder, ...args);
const server = join(root, "shop.git");
const onServer = (branch: string) => gitIn(server, "for-each-ref", "--format=%(objectname)", `refs/heads/${branch}`);
const commit = (name: string, text: string, message: string) => {
  writeFileSync(join(folder, name), text);
  git("add", name);
  git("commit", "-q", "-m", message);
};
const calls = () => {
  const file = join(answers, "calls.txt");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n==\n").filter(Boolean) : [];
};

const panel = page.getByRole("complementary", { name: "Files and git" });
const dialog = page.getByRole("dialog", { name: /^Pull request from/ });
const button = (name: string) => dialog.getByRole("button", { name, exact: true });
const title = dialog.getByRole("textbox", { name: "Title" });
const text = dialog.getByRole("textbox", { name: "Description" });
const open = async () => {
  await panel.getByRole("button", { name: "More actions" }).click();
  await panel.getByRole("button", { name: "Pull request…" }).click();
  await dialog.waitFor();
};
const isReady = (name: string) => until(`${name} is on`, () => button(name).isEnabled());

beforeAll(async () => {
  // Pages must not open in the browser of the person at the computer.
  await stage.app.evaluate(({ shell }) => {
    const links: string[] = [];
    Object.assign(globalThis, { links });
    shell.openExternal = async (link) => void links.push(link);
  });
  gitIn(root, "init", "-q", "--bare", "-b", "main", "shop.git");
  git("init", "-q", "-b", "main");
  for (const [name, value] of Object.entries({
    ...{ "user.name": "Test", "user.email": "t@test", "core.autocrlf": "false" },
    // If something asked the real server by mistake, it would get nowhere.
    "http.proxy": "http://127.0.0.1:9",
  }))
    git("config", name, value);
  commit("notes.md", "one\n", "The first commit");
  git("remote", "add", "origin", server);
  git("push", "-q", "-u", "origin", "main");
  git("remote", "set-url", "origin", "https://github.com/test/shop.git");
  git("remote", "set-url", "--push", "origin", server);
  git("switch", "-q", "-c", "feature/history-search");
  mkdirSync(join(folder, "src"));
  commit("src/search.ts", "export const search = 1;\n", "Search in the history");
  commit("notes.md", "one\ntwo\n", "Describe the search");
  await stage.call("setActiveProject", project.id);
  await page.getByRole("button", { name: "Git", exact: true }).first().click();
});
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

it("shows everything that would go, with first words from the commits", async () => {
  await open();
  expect(await title.inputValue()).toBe("History search");
  expect(await text.inputValue()).toBe("- Search in the history\n- Describe the search");
  await dialog.getByText("Not committed, does not go: favicon.png").waitFor();
  await dialog.getByText("Bold ones are not on the server yet: 2").waitFor();
  await dialog.getByRole("button", { name: /^search\.ts/ }).click();
  await dialog.getByRole("region", { name: "src/search.ts" }).getByText("export const search = 1;").waitFor();
  await isReady("Push + Pull request");
  // Without the branch on the server there is nothing it could be made from.
  expect(await button("Pull request").isDisabled()).toBe(true);
  expect(await button("Push").isEnabled()).toBe(true);
  await stage.shot("git-pull");
  await button("Cancel").click();
  expect(onServer("feature/history-search")).toBe("");
  expect(calls().every((call) => call.startsWith("pr\nlist"))).toBe(true);
});

it("has the agent write the title and the description", async () => {
  await stage.call("openChat", project.id, {});
  await open();
  await dialog.getByRole("button", { name: "Have the agent write both" }).click();
  await until("the title", async () => (await title.inputValue()) === "Search all of the history");
  await until("the list", async () => (await text.inputValue()) === "- One\n- Two");
});

it("sends nothing if an agent has committed meanwhile, and marks the new commit", async () => {
  commit("notes.md", "one\ntwo\nthree\n", "By an agent");
  await isReady("Push");
  await button("Push").click();
  await dialog.getByText("so nothing was sent").waitFor();
  expect(onServer("feature/history-search")).toBe("");
  const added = dialog.getByRole("listitem").filter({ hasText: "By an agent" });
  await added.getByText("New", { exact: true }).waitFor();
  await stage.shot("git-pull-moved");
  await button("Push").click();
  await dialog.waitFor({ state: "detached" });
  expect(onServer("feature/history-search")).toBe(git("rev-parse", "HEAD"));
  expect(calls().every((call) => call.startsWith("pr\nlist"))).toBe(true);
});

it("sends one more commit and makes the pull request", async () => {
  commit("notes.md", "one\n", "Shorter notes");
  await open();
  // Without a Push it would have less: that is shown before anything is made.
  await isReady("Pull request");
  await button("Pull request").click();
  await dialog.getByText("only what the server has already").waitFor();
  expect(await dialog.getByText("Shorter notes").count()).toBe(0);
  expect(await button("Push + Pull request").isDisabled()).toBe(true);
  expect(await button("Pull request").isEnabled()).toBe(true);
  expect(calls().every((call) => call.startsWith("pr\nlist"))).toBe(true);
  await stage.shot("git-pull-part");
  await button("Show all commits").click();
  await dialog.getByText("Shorter notes").waitFor();
  // What was written before is still there.
  expect(await title.inputValue()).toBe("Search all of the history");
  await title.fill('Search "all" $HOME');
  await text.fill("- Поиск\n- `git log`");
  await dialog.getByRole("checkbox", { name: "Draft" }).check();
  await isReady("Push + Pull request");
  await button("Push + Pull request").click();
  const made = page.getByRole("dialog", { name: "The pull request is there." });
  await made.getByText("https://github.com/test/shop/pull/42").waitFor();
  await made.getByRole("button", { name: "Close" }).first().click();
  expect(onServer("feature/history-search")).toBe(git("rev-parse", "HEAD"));
  expect(calls().at(-1)).toBe(
    [
      ...["pr", "create", "--repo=github.com/test/shop", "--base=main", "--head=feature/history-search"],
      ...['--title=Search "all" $HOME', "--body-file=-", "--draft", "--", "- Поиск", "- `git log`"],
    ].join("\n"),
  );
});

it("offers only Push if there is a pull request already", async () => {
  const url = "https://github.com/test/shop/pull/42";
  writeFileSync(join(answers, "open.json"), JSON.stringify([{ number: 42, title: "Search", url }]));
  commit("notes.md", "four\n", "One more");
  await open();
  await dialog.getByText("has the pull request #42").waitFor();
  expect(await title.count()).toBe(0);
  expect(await button("Push + Pull request").isDisabled()).toBe(true);
  expect(await button("Push").isEnabled()).toBe(true);
  await button("Cancel").click();
  rmSync(join(answers, "open.json"));
});

it("opens the page of GitHub without gh", async () => {
  writeFileSync(join(answers, "off"), "");
  await open();
  await dialog.getByText("gh is not logged in").waitFor();
  // Only for what the server has: the last commit stays here.
  const before = onServer("feature/history-search");
  await isReady("Pull request");
  await button("Pull request").click();
  await dialog.getByText("only what the server has already").waitFor();
  await button("Pull request").click();
  await dialog.waitFor({ state: "detached" });
  const links = await stage.app.evaluate(() => (globalThis as unknown as { links: string[] }).links);
  expect(links).toHaveLength(1);
  expect(links[0]).toMatch(/^https:\/\/github\.com\/test\/shop\/compare\/main\.\.\.feature\/history-search\?/);
  expect(onServer("feature/history-search")).toBe(before);
  expect(before).toBe(git("rev-parse", "HEAD~1"));
});
