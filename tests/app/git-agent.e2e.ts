import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { startStage, until } from "./harness";

/** The message of a commit by the agent of a chat; a stand-in answers. */
const stage = await startStage("git-agent", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project, folder } = stage;
const env = { ...process.env, GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1" };
const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, env, stdio: "pipe" }).toString().trim();
const put = (name: string, text: string) => writeFileSync(join(folder, name), text);

const panel = page.getByRole("complementary", { name: "Files and git" });
const message = panel.getByRole("textbox", { name: "What is done" });
const ask = panel.getByRole("button", { name: "Have the agent write it" });
const stop = panel.getByRole("button", { name: "Stop the agent" });
const tick = (name: string) => panel.getByRole("checkbox", { name });
const reason = (words: string) => until(words, async () => (await ask.getAttribute("title"))?.includes(words) ?? false);

beforeAll(async () => {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "t@test");
  put("notes.md", "one\n");
  await stage.call("setActiveProject", project.id);
  await page.getByRole("button", { name: "Git", exact: true }).first().click();
});

it("says why there is no message: no chat, or nothing that would go", async () => {
  await reason("no chat in this project");
  expect(await ask.isDisabled()).toBe(true);
  await stage.call("openChat", project.id, {});
  await reason("Tick the files");
  await tick("notes.md").click();
  await reason("Claude writes the message");
});

it("puts the message into the field, and Ctrl+Z brings back what was there", async () => {
  await message.fill("my own words");
  await ask.click();
  await until("the message", async () => (await message.inputValue()) === "Add notes.md\n\nIt was asked for.");
  await stage.shot("git-agent");
  expect(await page.getByRole("log").innerText()).not.toContain("notes.md");
  await message.press("Control+z");
  expect(await message.inputValue()).toBe("my own words");
  await message.press("Control+y");
  expect(await message.inputValue()).toBe("Add notes.md\n\nIt was asked for.");
});

it("stops, and leaves the field as it is", async () => {
  put("slow.md", "take your time\n");
  await tick("slow.md").click();
  await until("it is staged", async () => git("diff", "--cached", "--name-only").includes("slow.md"));
  await message.fill("still mine");
  await ask.click();
  await stop.click();
  await ask.waitFor();
  expect(await message.inputValue()).toBe("still mine");
  // A commit meanwhile makes the message pointless, so it ends the writing, too.
  await ask.click();
  await stop.waitFor();
  await panel.getByRole("button", { name: "Commit", exact: true }).click();
  await until("the commit", async () => git("log", "--all", "-1", "--format=%s") === "still mine");
  await ask.waitFor();
  // The history has the commit a moment before the window hears that git has ended.
  await until("the empty field", async () => (await message.inputValue()) === "");
});
