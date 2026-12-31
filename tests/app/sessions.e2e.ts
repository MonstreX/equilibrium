import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Locator } from "playwright-core";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { claudeProjectKey } from "../../src/main/env/paths";
import { DISTRO, isLinux, startStage, until } from "./harness";

const stage = await startStage("sessions", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { project } = stage;

/** A folder that is no project, and one that is gone. */
const stray = join(realpathSync(stage.home), "stray shop");
const gone = join(realpathSync(stage.home), "gone");
mkdirSync(stray);
save(stray, "11111111-1111-4111-8111-111111111111", "paint the shop");
save(gone, "22222222-2222-4222-8222-222222222222", "lost words");

function save(folder: string, sessionId: string, text: string): void {
  const common = { sessionId, cwd: folder, gitBranch: "feature/paint", isSidechain: false };
  const timestamp = "2026-03-02T10:00:00.000Z";
  const lines = [
    { type: "user", uuid: "u", parentUuid: null, message: { role: "user", content: text } },
    {
      ...{ type: "assistant", uuid: "a", parentUuid: "u" },
      message: {
        id: "m",
        role: "assistant",
        model: "claude-old-1",
        content: [{ type: "text", text: "It is blue now." }],
      },
    },
  ];
  const place = join(stage.home, ".claude", "projects", claudeProjectKey(folder));
  mkdirSync(place, { recursive: true });
  const written = lines.map((line) => JSON.stringify({ ...common, timestamp, ...line })).join("\n");
  writeFileSync(join(place, `${sessionId}.jsonl`), `${written}\n`);
}

const dialog = () => stage.page.getByRole("dialog", { name: "Session" });
const row = (text: string) => dialog().locator(".conversation", { hasText: text });
const log = () => stage.page.getByRole("log").innerText();
const question = (name: RegExp) => stage.page.getByRole("dialog", { name });
async function openAll(): Promise<void> {
  await stage.page.getByRole("button", { name: "Conversations of all projects" }).click();
  await dialog().getByText("Reading conversations…").waitFor({ state: "detached" });
}
async function choose(text: string, action: string): Promise<void> {
  await row(text)
    .getByRole("button", { name: /^Actions for the conversation/ })
    .click();
  await stage.page.locator(".menu:popover-open").getByRole("button", { name: action }).click();
}

it("shows the conversations of all folders and what is known of them", async () => {
  await stage.call("openChat", project.id, {});
  await stage.page.getByRole("textbox", { name: "Message", exact: true }).fill("hello there");
  await stage.page.keyboard.press("Enter");
  await until("the answer", async () => (await log()).includes("got: hello there"));
  await openAll();
  await row("lost words").getByText("its folder is not there any more").waitFor();
  await row("hello there").getByRole("button", { name: "Show the tab: “hello there”" }).waitFor();
  assert.equal(await dialog().locator(".conversation").count(), 3);
  expect(await row("hello there").innerText()).toContain(project.name);
  // The folder is told also of a project.
  expect(await row("hello there").locator(".project__path").getAttribute("title")).toBe(project.path);
  expect(await row("paint the shop").innerText()).toContain("stray shop");

  // The buttons of a row come with the pointer, nothing moves, and each answers to it, also in the chosen row.
  const ways = (text: string) => row(text).locator(".conversation__way");
  const seen = (text: string) =>
    row(text)
      .locator(".conversation__ways")
      .evaluate((one) => getComputedStyle(one).opacity);
  const ground = (one: Locator) => one.evaluate((element) => getComputedStyle(element).backgroundColor);
  await stage.page.getByRole("searchbox").hover();
  assert.equal(await dialog().locator(".conversation:has(> [aria-pressed=true])").count(), 1);
  assert.equal(await seen("hello there"), "1");
  await row("lost words").getByRole("button").first().click();
  await stage.page.getByRole("searchbox").hover();
  assert.equal(await seen("paint the shop"), "0");
  const before = await row("paint the shop").boundingBox();
  await row("paint the shop").hover();
  assert.equal(await seen("paint the shop"), "1");
  assert.deepEqual(await row("paint the shop").boundingBox(), before);
  expect(await ways("paint the shop").allInnerTexts()).toEqual(["Chat", "Terminal"]);
  expect(await ways("hello there").allInnerTexts()).toEqual(["Show the tab"]);
  for (const text of ["paint the shop", "lost words"]) {
    const buttons = [ways(text).first(), row(text).getByRole("button", { name: /^Look into/ })];
    for (const one of buttons) {
      await stage.page.getByRole("searchbox").hover();
      const rest = await ground(one);
      await one.hover();
      assert.notEqual(await ground(one), rest);
    }
  }
  await row("paint the shop").hover();
  await stage.shot("sessions-row");

  await choose("paint the shop", "Look inside");
  const viewer = question(/^paint the shop$/);
  await viewer.getByText("It is blue now.").waitFor();
  const facts = await viewer.locator(".facts").innerText();
  for (const fact of [stray, "Claude · claude-old-1", "Main", "feature/paint"]) expect(facts).toContain(fact);
  await stage.page.keyboard.press("Escape");
  await viewer.waitFor({ state: "detached" });
  await stage.shot("sessions");

  await stage.page.getByRole("searchbox").fill("FEATURE paint blue");
  await dialog().getByText("No conversations found.").waitFor();
  await stage.page.getByRole("searchbox").fill("feature stray");
  await row("paint the shop").waitFor();
  assert.equal(await dialog().locator(".conversation").count(), 1);
  await stage.page.getByRole("searchbox").fill("");
  await dialog().getByLabel("Project").selectOption({ label: project.name });
  await until("only its own", async () => (await dialog().locator(".conversation").allInnerTexts()).length === 1);
  await row("hello there").waitFor();
  await dialog().getByLabel("Project").selectOption({ label: "All projects" });
  await row("lost words").waitFor();
});

it("finds what was said in a conversation and quotes it, unless the user wants no index", async () => {
  const words = stage.page.getByRole("searchbox");
  const file = join(stage.dataDir, "texts.db");
  // The agent has said it in both; the user sees where.
  await words.fill("BLUE no");
  await until("two", async () => (await dialog().locator(".conversation__quote").count()) === 2);
  await row("paint the shop").getByText("It is blue now.").waitFor();
  assert.equal(await row("paint the shop").locator("mark").first().innerText(), "blue");
  await stage.shot("sessions-texts");
  await words.fill("blue paint the");
  await until("none", async () => (await dialog().locator(".conversation").count()) === 0);
  await words.fill("");
  expect(existsSync(file)).toBe(true);
  await stage.call("updateSettings", { searchTexts: false });
  await words.fill("blue");
  await until("nothing", async () => (await dialog().locator(".conversation").count()) === 0);
  expect(existsSync(file)).toBe(false);
  await stage.call("updateSettings", { searchTexts: true });
  await dialog().getByRole("button", { name: "Search again" }).click();
  await until("both again", async () => (await dialog().locator(".conversation__quote").count()) === 2);
  await words.fill("");
});

it("renames, archives and deletes", async () => {
  await choose("lost words", "Rename…");
  await question(/^Rename the conversation$/).waitFor();
  await stage.page.keyboard.press("Escape");
  await question(/^Rename the conversation$/).waitFor({ state: "detached" });
  // Esc gives up the name and not the list.
  await row("lost words").waitFor();
  await choose("lost words", "Rename…");
  const naming = question(/^Rename the conversation$/);
  await naming.getByRole("textbox").fill("The lost shop");
  await stage.page.keyboard.press("Enter");
  await row("The lost shop").waitFor();
  await naming.waitFor({ state: "detached" });

  await choose("The lost shop", "Put into the archive");
  await row("The lost shop").waitFor({ state: "detached" });
  await dialog().getByLabel("Archive").check();
  await row("The lost shop").waitFor();
  assert.equal(await dialog().locator(".conversation").count(), 1);
  await choose("The lost shop", "Take out of the archive");
  await dialog().getByLabel("Archive").uncheck();
  await row("The lost shop").waitFor();

  await choose("The lost shop", "Delete…");
  await question(/^Delete the conversation/)
    .getByRole("button", { name: "Cancel" })
    .click();
  await row("The lost shop").waitFor();
  await choose("The lost shop", "Delete…");
  await question(/^Delete the conversation/)
    .getByRole("button", { name: "Delete for good" })
    .click();
  await row("The lost shop").waitFor({ state: "detached" });
  const { sessions: left } = await stage.call("listSessions", { env: host.env }, "claude");
  expect(left.map(({ title }) => title).sort()).toEqual(["hello there", "paint the shop"]);
  const said = await stage.call("findTexts", "lost words");
  expect(said).toEqual([]);
  expect(await stage.call("findTexts", "blue")).toHaveLength(1);

  // One that is open stays, and the user learns why.
  await choose("hello there", "Delete…");
  await question(/^Delete the conversation/)
    .getByRole("button", { name: "Delete for good" })
    .click();
  await dialog().getByText("This conversation is open in").waitFor();
  await row("hello there").waitFor();
  await stage.shot("message-in-window");
  // It stands between the title and the content and covers no button.
  const placeOf = async (one: Locator) => {
    const box = await one.boundingBox();
    assert(box);
    return { top: box.y, end: box.y + box.height };
  };
  const message = await placeOf(dialog().locator(".toast"));
  expect(message.top).toBeGreaterThanOrEqual((await placeOf(dialog().locator(".modal__title"))).end);
  expect(message.end).toBeLessThanOrEqual((await placeOf(dialog().locator(".session__pages"))).top);
  for (const name of ["Search again", "Show the tab"]) {
    expect((await placeOf(dialog().getByRole("button", { name, exact: true }))).top).toBeGreaterThan(message.end);
  }
  await dialog().locator(".toast").getByRole("button").click();
});

it.runIf(!isLinux)("shows the systems, and hides one the user does not want", async () => {
  const system = (name: string) => dialog().locator(".system", { hasText: name });
  await system("Windows").getByText("ready").waitFor();
  assert.equal(await system("Windows").locator(".system__count").innerText(), "2");
  // Its agents have kept nothing in the home folder of the tests.
  await system(DISTRO).getByText("ready").waitFor();
  const systems = await stage.call("listSystems");
  const stopped = systems.filter(({ isRunning }) => !isRunning).map(({ env }) => env.slice("wsl:".length));
  assert.equal(await dialog().getByText("not running").count(), stopped.length);
  const note = dialog().getByRole("status").filter({ hasText: "Not everything is shown" });
  assert.equal(await note.count(), stopped.length > 0 ? 1 : 0);
  if (stopped.length > 0) for (const name of stopped) expect(await note.innerText()).toContain(name);
  await stage.shot("sessions-systems");

  await dialog().getByRole("checkbox", { name: "Windows" }).uncheck();
  await dialog().getByText("No conversations found.").waitFor();
  await dialog().getByRole("checkbox", { name: "Windows" }).check();
  await row("paint the shop").waitFor();
  await dialog().getByRole("checkbox", { name: DISTRO }).uncheck();
  await system(DISTRO).getByText("not searched").waitFor();
});

it("has the list and the choice of the systems again after a failure", async () => {
  await stage.page.waitForTimeout(800);
  await stage.kill();
  await stage.start();
  const [kept] = (await stage.call("keptSessions")).filter(
    ({ env, provider }) => env === host.env && provider === "claude",
  );
  expect(kept.sessions.map(({ title }) => title).sort()).toEqual(["hello there", "paint the shop"]);
  expect(kept.sessions.find(({ title }) => title === "hello there")?.projectId).toBe(project.id);
  await openAll();
  if (!isLinux) {
    assert(!(await dialog().getByRole("checkbox", { name: DISTRO }).isChecked()));
    await dialog().getByRole("checkbox", { name: DISTRO }).check();
  }
  // A new conversation is found when the user wants a new search.
  save(stray, "33333333-3333-4333-8333-333333333333", `sell the shop https://example.org/${"long".repeat(80)}`);
  await dialog().getByRole("button", { name: "Search again" }).click();
  await row("sell the shop").waitFor();
  // A word that is longer than the line does not make the list wider than its window.
  await stage.page.getByRole("searchbox").fill("sell example");
  await row("sell the shop").locator(".conversation__quote").waitFor();
  const list = dialog().locator(".folder-list");
  expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await stage.page.getByRole("searchbox").fill("");
  await row("paint the shop").waitFor();
});

it("goes on with a conversation of a folder that was no project", async () => {
  // One click only chooses it.
  await row("paint the shop").getByRole("button").first().dblclick();
  const adding = question(/^Add the folder as a project/);
  await adding.getByText(stray).waitFor();
  await adding.getByRole("button", { name: "Add and go on" }).click();
  await until("the conversation", async () => (await log()).includes("It is blue now."));
  const { projects, activeProjectId } = await stage.call("getState");
  const added = projects.find(({ id }) => id === activeProjectId);
  assert.equal(added?.name, basename(stray));
  assert.deepEqual(stage.problems, []);
});
