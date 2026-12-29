import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeAll, expect, it } from "vitest";
import { by, startStage, until } from "./harness";

const stage = await startStage("file-list");
const { project, folder } = stage;
const panel = () => stage.page.getByRole("complementary", { name: "Files and git" });
const entry = (name: string) => panel().getByRole("button", { name, exact: true });

const env = {
  ...process.env,
  ...{ GIT_CONFIG_GLOBAL: by("NUL", "/dev/null"), GIT_CONFIG_NOSYSTEM: "1" },
  ...{ GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "t@test", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "t@test" },
};
const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, env, stdio: "pipe" });
const write = (names: string, content = "text\n") => {
  for (const name of names.split(" ")) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
};
/** Name of the colour the text has, by the variables of the theme. */
const colorOf = (name: string, part = ".file-tree__name") =>
  entry(name)
    .locator(part)
    .evaluate((element) => {
      const probe = document.createElement("i");
      document.body.append(probe);
      const own = getComputedStyle(element).color;
      const names = ["modified", "added", "new", "conflict", "ignored", "deleted"];
      const found = names.find((status) => {
        probe.style.color = `var(--color-git-${status})`;
        return getComputedStyle(probe).color === own;
      });
      probe.remove();
      return found ?? "usual";
    });
/** Whether the icon has really been drawn: a wrong address leaves an empty place and says nothing. */
const drawn = () =>
  panel()
    .locator("img.file-icon")
    .evaluateAll((all) => (all as HTMLImageElement[]).every((image) => image.complete && image.naturalWidth > 0));
const iconOf = (name: string) => entry(name).locator("img.file-icon").getAttribute("src");
/** The shares of the picture by which each two of these icons differ as they are seen: without colours. */
const differences = async (names: string[]) => {
  const addresses = await Promise.all(names.map(iconOf));
  return stage.page.evaluate(async (all) => {
    const SIDE = 32;
    const context = new OffscreenCanvas(SIDE, SIDE).getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no canvas");
    context.filter = "grayscale(1)";
    // On another ground than that of the theme its lines could be hard to see.
    const ground = getComputedStyle(document.documentElement).getPropertyValue("--color-surface").trim();
    if (!ground) throw new Error("no ground");
    const pictures: Uint8ClampedArray[] = [];
    for (const address of all) {
      const image = new Image();
      image.src = address ?? "";
      await image.decode();
      context.fillStyle = ground;
      context.fillRect(0, 0, SIDE, SIDE);
      context.drawImage(image, 0, 0, SIDE, SIDE);
      pictures.push(context.getImageData(0, 0, SIDE, SIDE).data);
    }
    return pictures.flatMap((one, index) =>
      pictures.slice(index + 1).map((other) => {
        const changed = one.filter((value, at) => at % 4 === 0 && Math.abs(value - (other[at] ?? 0)) > 48);
        return changed.length / SIDE ** 2;
      }),
    );
  }, addresses);
};

beforeAll(async () => {
  write("src/deep/main.ts src/util.js docs/readme.md same.php gone.txt changed.css .gitignore Dockerfile style.scss");
  write("package.json", "{}\n");
  write("tests/a.txt dist/a.txt assets/a.txt far2l-source/a.txt");
  write("main.go main.py main.rs main.cs Main.java app.vue data.sql page.html logo.svg run.ps1 conf.toml pack.zip");
  write(".gitignore", "node_modules\n*.log\n");
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  git("add", ".");
  git("commit", "-q", "-m", "First");
  write("changed.css src/deep/main.ts", "changed\n");
  write("added.json", "{}\n");
  git("add", "added.json");
  write("fresh.yaml debug.log node_modules/a/index.js");
  rmSync(join(folder, "gone.txt"));
  await stage.call("setActiveProject", project.id);
});

it("colours the names by their status in git, and says it in words", async () => {
  await entry("changed.css modified").waitFor();
  await entry("src has changes").click();
  await entry("deep has changes").click();
  const colors = {
    "changed.css modified": "modified",
    "added.json added": "added",
    "fresh.yaml new": "new",
    "debug.log ignored": "ignored",
    "node_modules ignored": "ignored",
    "src has changes": "modified",
    "main.ts modified": "modified",
    "same.php": "usual",
    docs: "usual",
  };
  for (const [name, color] of Object.entries(colors)) assert.equal(await colorOf(name), color, name);
  assert.equal(await entry("fresh.yaml new").getAttribute("title"), "fresh.yaml (new)");
  await stage.shot("file-list");
});

it("follows the status in the tab of an open file and in the Git tab", async () => {
  await entry("same.php").click();
  const title = stage.page.locator(".tab-bar__tab--active .tab-label__title");
  await until("the tab", async () => (await title.innerText()) === "same.php");
  assert.equal(await title.getAttribute("class"), "tab-label__title");
  await stage.page.locator(".tab-bar__tab--active .tab-icon img.file-icon").waitFor();
  write("same.php", "changed\n");
  await until("the colour", async () => (await title.getAttribute("class"))?.includes("git-status--modified"));
  // A repository inside of this one is one entry, and a folder.
  mkdirSync(join(folder, "nested"));
  execFileSync("git", ["init", "-q"], { cwd: join(folder, "nested"), env, stdio: "pipe" });
  write("nested/own.txt");
  await entry("nested new").waitFor();
  const closed = await iconOf("nested new");
  await panel().getByRole("button", { name: "Git", exact: true }).click();
  assert.equal(await iconOf("nested/ new"), closed);
  await entry("gone.txt deleted").waitFor();
  assert.equal(await colorOf("gone.txt deleted", ".git-panel__path"), "deleted");
  assert.equal(await colorOf("same.php modified", ".git-panel__path"), "modified");
  assert(await drawn());
  await stage.shot("file-list-git");
  await panel().getByRole("button", { name: "Files", exact: true }).click();
});

it("shows a file that was taken out of git and is ignored now as such, not as deleted", async () => {
  write("kept.local", "secret\n");
  git("add", "-f", "kept.local");
  git("commit", "-qm", "by mistake", "--", "kept.local");
  write(".git/info/exclude", "*.local\n");
  git("rm", "-q", "--cached", "kept.local");
  await entry("kept.local ignored").waitFor();
});

it("shows in the tab also that git ignores the file, and changes while the panel is hidden", async () => {
  const title = stage.page.locator(".tab-bar__tab--active .tab-label__title");
  const label = stage.page.locator(".tab-bar__tab--active .tab-label");
  const has = (status: string) =>
    until(status, async () => (await title.getAttribute("class"))?.includes(`git-status--${status}`));
  // In Windows under another spelling, as a program may name it.
  await stage.call("openFile", project.id, by("DEBUG.log", "debug.log"));
  await has("ignored");
  assert.match((await label.getAttribute("title")) ?? "", /\(ignored\)$/);
  await stage.call("openFile", project.id, by("SRC/util.js", "src/util.js"));
  await until("the tab", async () => (await title.innerText()) === "util.js");
  assert.equal(await title.getAttribute("class"), "tab-label__title");
  await stage.call("updateSettings", { rightHidden: true });
  await panel().waitFor({ state: "detached" });
  write("src/util.js", "changed\n");
  await has("modified");
  await stage.call("updateSettings", { rightHidden: false });
  await panel().waitFor();
});

it("draws the icons of the chosen set, in dark and light themes, and keeps the choice", async () => {
  const seen = new Set<string | null>();
  for (const theme of ["graphite", "paper"]) {
    await stage.call("updateSettings", { theme });
    for (const fileIcons of ["material", "mono", "jetbrains"] as const) {
      await stage.call("updateSettings", { fileIcons });
      await stage.page.locator(`.file-tree .file-icon--${fileIcons}`).first().waitFor();
      await until("the icons", drawn);
      if (fileIcons !== "mono") seen.add(await iconOf("conf.toml"));
      // Both are of the same kind: nothing but the icon tells that a folder is open.
      assert.notEqual(await iconOf("nested new"), await iconOf("deep has changes"), "a closed and an open folder");
      const kinds = ["docs", "tests", "dist", "assets", "far2l-source"];
      assert.equal(new Set(await Promise.all(kinds.map(iconOf))).size, kinds.length, "kinds of folders");
      if (fileIcons === "mono") {
        const shares = await differences(kinds);
        assert(Math.min(...shares) > 0.05, `each two kinds look different without colours: ${shares}`);
      }
      await entry("docs").locator(".chevron").waitFor();
      assert.equal(await entry("package.json").locator(".chevron").count(), 0, "arrows are for folders");
      await stage.shot(`file-list-${theme}-${fileIcons}`);
    }
  }
  expect(seen.size).toBe(4);
  await stage.page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = stage.page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Files and git", exact: true }).click();
  await dialog.getByLabel("Icons of files and folders", { exact: true }).selectOption({ label: "No icons" });
  await stage.shot("file-list-settings");
  await stage.page.keyboard.press("Escape");
  await until("no icons", async () => (await stage.page.locator("img.file-icon").count()) === 0);
  await stage.page.locator(".tab-bar__tab--active .tab-icon svg").waitFor();
  // Nothing else tells then that a folder can be opened.
  await entry("docs").locator(".chevron").waitFor();
  assert.equal(await entry("package.json").locator(".chevron").count(), 0);
  await stage.shot("file-list-no-icons");
  await stage.call("updateSettings", { fileIcons: "material" });
  await stage.app.close();
  await stage.start();
  await stage.page.locator(".file-tree .file-icon--material").first().waitFor();
});

it("unfolds a folder smoothly and takes its files away when it is folded up", async () => {
  await stage.call("setActiveProject", project.id);
  const slot = panel().locator(".file-tree__folder", { hasText: "readme.md" });
  await stage.page.evaluate(() => {
    document.addEventListener("transitionend", ({ propertyName }) => {
      if (propertyName === "grid-template-rows") document.body.dataset.unfolded = "yes";
    });
  });
  await entry("docs").click();
  await entry("readme.md").waitFor();
  await until("the movement", () => stage.page.evaluate(() => document.body.dataset.unfolded === "yes"));
  await until("it is open", async () => ((await slot.boundingBox())?.height ?? 0) > 15);
  await entry("docs").click();
  await slot.waitFor({ state: "detached" });
});

it("has met no error of its own", () => {
  expect(stage.problems).toEqual([]);
});
