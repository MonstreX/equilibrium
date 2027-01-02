import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { claudeProjectKey } from "../../src/main/env/paths";
import type { Project, Tab } from "../../src/shared/types";
import { by, CMD, inLinux, isLinux, LINUX, startStage, until } from "./harness";

const stage = await startStage("accounts", (home) => {
  for (const profile of [".claude", ".claude-acc2"]) {
    mkdirSync(join(home, profile));
    writeFileSync(join(home, profile, ".credentials.json"), "{}");
  }
  writeFileSync(join(home, ".claude", "CLAUDE.md"), "rules");
  mkdirSync(join(home, ".claude", "skills", "one"), { recursive: true });
  writeFileSync(join(home, ".claude", "skills", "one", "SKILL.md"), "skill");
});
const { project, home, page } = stage;
const main = join(home, ".claude");
const second = join(home, ".claude-acc2");
const conversations = (profile: string, { path }: Project) => join(profile, "projects", claudeProjectKey(path));

const card = () => page.locator(".project", { hasText: project.name }).first();
/** For the active tab. */
async function choose(name: string): Promise<void> {
  await page.getByRole("button", { name: /^Agent and account/ }).click();
  const window = page.getByRole("dialog", { name: "Agent and account of this terminal" });
  await window.locator(".worker", { hasText: name }).getByRole("radio").check();
  await window.getByRole("button", { name: "Switch", exact: true }).click();
}
/** The menu beside an item of the menu for a new tab. */
async function beside(name: string) {
  await page.getByRole("button", { name: "New tab" }).click();
  await page.getByRole("button", { name, exact: true }).hover();
  return page.locator(".menu--side:popover-open");
}
/** The card shows the account of the active tab only in its hint. */
const under = (name: string) => card().locator(`.usage[title^="Account: ${name}"]`).waitFor();
const part = (id: string, number: string) => card().locator(`.usage__part--${id}`, { hasText: number }).waitFor();
const text = async (tab: Tab) => (await stage.output(tab)).replaceAll(/\r?\n/g, " ");

let agent: Tab;
let server: Tab;

it("finds the existing profiles and shows the limits of the current one", async () => {
  // Without a tab there is nothing to show.
  assert.equal(await page.locator(".usage").count(), 0);
  server = await stage.openShell(project, CMD);
  // By default only the sign below the icon tells of the limits, and only while an agent is open.
  await page.locator(".tab-bar__tab--active").waitFor();
  assert.equal(await page.locator(".project .usage__part, .tab-bar .usage__part").count(), 0);
  await stage.call("updateSettings", { usageInProjects: true, usageInTabs: true });
  await under("Main");
  await part("five-hours", "7%");
  await part("week", "85%");
  // An agent that is typed into the shell works under the same account.
  await page.locator(".status-bar .usage__part--week", { hasText: "85%" }).waitFor();
  await card().locator(".usage__percent--high").waitFor();
  await card().locator(".provider-icon--claude").waitFor();
  const bars = await card()
    .locator(".usage__track")
    .evaluateAll((all) => all.map((bar) => bar.getBoundingClientRect()));
  assert.equal(new Set(bars.map(({ y }) => Math.round(y))).size, 1);
  assert(bars.every(({ width }) => width >= 12));
  assert(bars.every(({ width }) => Math.abs(width - bars[0].width) < 1));
  const { accounts } = await stage.call("getState");
  expect(accounts.map(({ name, dir, env }) => [name, dir, env])).toEqual([
    ["Main", null, host.env],
    ["acc2", second, host.env],
  ]);
});

it("continues the conversation under another account and leaves the other tabs running", async () => {
  await stage.showTab(server);
  await stage.type(by("ping -n 100 127.0.0.1 > nul", "sleep 100"));
  // A project has no accounts of its own to choose from.
  await card().locator(".project__select").click({ button: "right" });
  await page.getByRole("button", { name: "Project commands…" }).waitFor();
  assert.equal(await page.locator(".menu:popover-open", { hasText: "acc2" }).count(), 0);
  await page.keyboard.press("Escape");
  agent = await stage.newSession("Claude Code", "Terminal", "Main");
  await until("the agent starts", async () => (await text(agent)).includes("profile=[] messages=0"));
  await until("the agent rests", async () => (await stage.tabState(agent)) === "idle");
  await stage.showTab(agent);
  await stage.type("hello");
  await until("the answer", async () => (await text(agent)).includes("got hello"));

  await choose("acc2");
  await until("the same conversation", async () => (await text(agent)).includes(`profile=[${second}] messages=1`));
  await under("acc2");
  assert.equal(realpathSync(conversations(second, project)), realpathSync(conversations(main, project)));
  assert.equal(await stage.tabState(server), "working");
  await stage.shot("accounts");
});

it("asks before it stops an answer", async () => {
  await until("the agent rests", async () => (await stage.tabState(agent)) === "idle");
  await stage.showTab(agent);
  await stage.type("work");
  await until("the agent works", async () => (await stage.tabState(agent)) === "working");
  await choose("Main");
  await page.getByRole("button", { name: "Cancel" }).click();
  await under("acc2");
  await choose("Main");
  await page.getByRole("button", { name: "Stop and switch" }).click();
  await until("the first account", async () => (await text(agent)).includes("profile=[] messages=2"));
});

it.runIf(!isLinux)("offers the shells and the commands beside their entries, and no accounts", async () => {
  await stage.call("updateProject", project.id, {
    commands: [{ id: "one", name: "Server", command: "echo ready", shell: "cmd" }],
  });
  // On the way into the menu at the side the pointer crosses the next items, whose own menu has to wait.
  const terminal = await beside("Terminal");
  assert.equal(await page.locator(".menu:popover-open", { hasText: "acc2" }).count(), 0);
  const sideOf = (name: string) =>
    page
      .locator(".menu__more", { has: page.getByRole("button", { name, exact: true }) })
      .locator(".menu--side:popover-open");
  const [from, to] = [
    await page.getByRole("button", { name: "Terminal", exact: true }).boundingBox(),
    await terminal.getByRole("button").last().boundingBox(),
  ];
  if (!from || !to) assert.fail("not seen");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });
  await page.waitForTimeout(500);
  assert.equal(await sideOf("Terminal").count(), 1);
  assert.equal(await sideOf("Commands of the project").count(), 0);
  // But it opens if the pointer rests there.
  await page.getByRole("button", { name: "Commands of the project", exact: true }).hover();
  await sideOf("Commands of the project").getByRole("button", { name: "Server", exact: true }).waitFor();
  await stage.shot("new-tab");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
});

it("opens a tab under another account and shows what every tab has used", async () => {
  const own = await stage.newSession("Claude Code", "Terminal", "acc2");
  await until("the other account", async () => (await text(own)).includes(`profile=[${second}] messages=0`));
  await until("the agent rests", async () => (await stage.tabState(own)) === "idle");
  await stage.showTab(own);
  await under("acc2");
  await stage.type("hello");
  await part("context", "10%");
  await stage.type("limits");
  await part("context", "20%");
  await part("five-hours", "64%");
  const active = page.locator(".tab-bar__tab--active");
  const place = async (part: string) => (await active.locator(part).boundingBox()) ?? assert.fail(part);
  const bars = await active
    .locator(".usage--mini .usage__track")
    .evaluateAll((tracks) => tracks.map((track) => track.getBoundingClientRect().y));
  // Three bars in one line under the sign of the agent and the name, and no numbers.
  assert.equal(bars.length, 3);
  assert.equal(new Set(bars).size, 1);
  const [icon, title] = [await place(".provider-icon--claude"), await place(".tab-label__title")];
  assert(Math.abs(icon.y + icon.height / 2 - title.y - title.height / 2) <= 1);
  assert(bars[0] > Math.max(icon.y + icon.height, title.y + title.height));
  assert.doesNotMatch(await active.innerText(), /%/);
  // The week of the account is at 85 %, so both limits stand below the icon, inside of the card.
  const sign = card().locator(".limit-sign");
  await sign.and(page.getByTitle(/Week: 85%/)).waitFor();
  assert.equal(await sign.locator(".limit-sign__bar").count(), 2);
  const thick = await sign
    .locator(".limit-sign__bar, .limit-sign__fill")
    .evaluateAll((bars) => bars.map((bar) => bar.getBoundingClientRect().height));
  assert.deepEqual(thick, [2, 2, 2, 2]);
  assert.equal(await sign.locator(".limit-sign__bar--week.limit-sign__bar--high").count(), 1);
  const [below, image, whole] = [
    (await sign.boundingBox()) ?? assert.fail("no sign"),
    (await card().locator(".project-icon").boundingBox()) ?? assert.fail("no icon"),
    (await card().boundingBox()) ?? assert.fail("no card"),
  ];
  assert(below.y >= image.y + image.height && below.y + below.height <= whole.y + whole.height);
  assert(Math.abs(below.width - image.width) <= 1);
  await stage.call("updateSettings", { usageOnIcons: false });
  await sign.waitFor({ state: "detached" });
  await stage.call("updateSettings", { usageOnIcons: true, usageInProjects: false, usageInTabs: false });
  await page.locator(".tab-bar .usage__part").first().waitFor({ state: "detached" });
  await sign.waitFor();
  await page.locator(".sidebar").screenshot({ path: "test-results/limit-sign.png" });
  await stage.call("updateSettings", { usageInProjects: true, usageInTabs: true });
  await sign.waitFor();
  // Every agent has written once and more: its context is its own, the limits are those of its account.
  await stage.showTab(agent);
  await under("Main");
  await part("five-hours", "7%");
  await stage.shot("usage");

  await stage.showTab(own);
  await choose("Main");
  await until("the account of the project", async () => (await text(own)).includes("profile=[] messages=2"));
  await under("Main");
  await stage.call("closeTab", own.id);
});

it("uses the account of the project for claude typed by hand", async () => {
  await until("the agent rests", async () => (await stage.tabState(agent)) === "idle");
  const [, { id }] = (await stage.call("getState")).accounts;
  assert.deepEqual(await stage.call("switchAccount", project.id, id), { status: "ok" });
  const tab = await stage.openShell(project, CMD);
  await stage.type('claude one "two 2"');
  await until("the profile", async () => (await text(tab)).includes(`profile=[${second}] args=[one two 2]`));
});

it("asks before it merges two sets of conversations and keeps a copy", async () => {
  const other = join(stage.folder, "other");
  mkdirSync(other);
  const added = await stage.call("addProject", { env: host.env, path: other });
  for (const [profile, file, content] of [
    [main, "same.jsonl", "main"],
    [second, "same.jsonl", "second"],
    [second, "memory/note.md", "note"],
  ]) {
    mkdirSync(join(conversations(profile, added), "memory"), { recursive: true });
    writeFileSync(join(conversations(profile, added), file), content);
  }
  const window = await stage.sessions("New");
  await window.locator(".worker", { hasText: "acc2" }).getByRole("radio").check();
  await window.getByRole("radio", { name: "Terminal", exact: true }).check();
  await window.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByText("Files: 2").waitFor();
  await stage.shot("merge");
  const opened = async () => (await stage.call("getState")).tabs.find(({ projectId }) => projectId === added.id);
  assert.equal(await opened(), undefined);
  await page.getByRole("button", { name: "Merge" }).click();
  await until("the tab", async () => (await opened()) !== undefined);
  const read = (...parts: string[]) => readFileSync(join(...parts), "utf8");
  assert.equal(read(conversations(main, added), "same.jsonl"), "main");
  assert.equal(read(conversations(main, added), "memory", "note.md"), "note");
  const backups = join(second, "backups", "ade");
  const [copy] = readdirSync(backups);
  assert.equal(read(backups, copy, "same.jsonl"), "second");
});

it("creates a profile, logs in and shows its limits", async () => {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Agents and accounts", exact: true }).click();
  const rows = page.locator(".agents__account");
  await rows.filter({ hasText: "acc2" }).click();
  await page.getByText(".claude-acc2@test · pro").waitFor();
  // Both work already, so nothing asks for a login.
  for (const name of ["Main", "acc2"]) {
    await rows.filter({ hasText: name }).click();
    const details = page.getByRole("region", { name, exact: true });
    await details.getByRole("button", { name: "Log in again" }).waitFor();
    assert.equal(await details.getByRole("button", { name: "Log in", exact: true }).count(), 0);
  }
  await page.getByRole("button", { name: "Add…" }).click();
  await page.getByRole("button", { name: "Find existing" }).click();
  await page.getByText("No new profiles").waitFor();
  await stage.shot("accounts-dialog");
  await page.getByRole("textbox", { name: "Name of the new account" }).fill("Work 3");
  const before = (await stage.call("getState")).tabs.map(({ id }) => id);
  await page.getByRole("button", { name: "Add and log in" }).click();
  const profile = join(home, ".claude-work-3");
  // The login has a window of its own, which goes when it is done, and nothing is left of it.
  await page.getByRole("dialog", { name: /Work 3/ }).waitFor();
  await until("the login", async () => existsSync(join(profile, ".credentials.json")));
  await page.getByRole("dialog", { name: /Work 3/ }).waitFor({ state: "detached" });
  assert.deepEqual(
    (await stage.call("getState")).tabs.map(({ id }) => id),
    before,
  );
  await page.getByRole("region", { name: "Work 3" }).getByText(".claude-work-3@test · pro").waitFor();
  // The signs of the accounts stand below the name of their agent, and their own names further to the right.
  const lefts = await page.locator(".agents").evaluate((all) => {
    const left = (selector: string) => Math.round(all.querySelector(selector)?.getBoundingClientRect().left ?? 0);
    return {
      agent: left(".agents__list > li > .agents__entry > .agents__name"),
      sign: left(".agents__account > .account-sign"),
      account: left(".agents__account > .agents__name"),
      add: left(".agents__list + .agents__entry > .agents__name"),
    };
  });
  expect([lefts.sign, lefts.add]).toEqual([lefts.agent, lefts.agent]);
  expect(lefts.account).toBeGreaterThan(lefts.agent + 20);
  await stage.shot("accounts-added");
  assert.equal(readFileSync(join(profile, "CLAUDE.md"), "utf8"), "@~/.claude/CLAUDE.md\n");
  assert.equal(readFileSync(join(profile, "skills", "one", "SKILL.md"), "utf8"), "skill");
  const { accounts } = await stage.call("getState");
  await until(
    "the limits",
    async () => (await stage.call("getState")).limits[accounts[2].id]?.fiveHour?.usedPercent === 14,
  );
});

it.runIf(!isLinux)(
  "makes a profile in WSL with linked rules, and uses it in the terminals of the project",
  async () => {
    // No agent is typed here: in the terminals of WSL it would be the user's real one.
    const { linuxProject, linuxFolder } = stage;
    const linuxHome = stage.linuxHome;
    inLinux(`cd ${linuxHome} && mkdir -p .claude/skills rules/one && echo rules > rules/all.md && echo skill > rules/one/SKILL.md
    ln -s ../rules/all.md .claude/CLAUDE.md && ln -s ../../rules/one .claude/skills/one`);
    const env = LINUX;
    const account = await stage.call("addAccount", { provider: "claude", env, name: "Linux" });
    assert.equal(account.dir, `${linuxHome}/.claude-linux`);
    assert.equal(inLinux(`cat ${account.dir}/CLAUDE.md`), "@~/.claude/CLAUDE.md");
    assert.equal(inLinux(`cat ${account.dir}/skills/one/SKILL.md`), "skill");

    // The only account there is, although not the default one: the window begins with it.
    const { activeProjectId } = await stage.call("getState");
    await stage.call("setActiveProject", linuxProject.id);
    await page.locator(".project", { hasText: "/tmp/" }).locator(".project__select").waitFor();
    await page.keyboard.press("Escape");
    const window = await stage.sessions("New");
    await window.locator(".worker:has(:checked)", { hasText: "Linux" }).waitFor();
    assert.equal(await window.locator(".worker", { hasText: "Claude Code" }).count(), 1);
    await page.keyboard.press("Escape");
    await stage.call("setActiveProject", activeProjectId ?? project.id);

    assert.deepEqual(await stage.call("switchAccount", linuxProject.id, account.id), { status: "ok" });
    await stage.call("refreshLimits", [account.id], true);
    assert.equal((await stage.call("getState")).limits[account.id].fiveHour?.usedPercent, 33);
    const key = claudeProjectKey(linuxFolder);
    assert.equal(inLinux(`readlink ${account.dir}/projects/${key}`), `${linuxHome}/.claude/projects/${key}`);
    const tab = await stage.openShell(linuxProject, env);
    await stage.type('echo "profile=$(cat "$ADE_RUN_DIR/claude")" $(type -t claude)');
    await until("the profile", async () => (await text(tab)).includes(`profile=${account.dir} function`));
  },
);

it("shows the age of the limits while nothing else happens", async () => {
  await page.clock.install();
  await page.reload();
  await part("week", "85%");
  assert.equal(await card().locator(".usage__part--old").count(), 0);
  await page.clock.fastForward(16 * 60_000);
  // The context comes from the agent itself and is not older than its last answer.
  await until("two pale bars", async () => (await card().locator(".usage__part--old").count()) === 2);
  await page.clock.resume();
});

it("goes on with the conversation after a restart", async () => {
  await stage.app.close();
  await stage.start();
  await stage.showTab(agent);
  await until("the conversation", async () => (await text(agent)).includes(`profile=[${second}] messages=2`));
  expect(stage.problems).toEqual([]);
});
