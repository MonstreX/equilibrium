import assert from "node:assert/strict";
import { mkdirSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeProjectKey } from "../../src/main/env/paths";
import { startStage, until } from "./harness";

const stage = await startStage("viewer", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project } = stage;
const folder = realpathSync(stage.folder);
/** A folder that is no project. */
const stray = join(realpathSync(stage.home), "stray shop");
mkdirSync(stray);
writeFileSync(join(folder, "notes.md"), "# The notes\n");

const PAIRS = 400;
const FIRST_DAY = Date.UTC(2026, 2, 2, 8);
const SECOND_DAY = Date.UTC(2026, 2, 3, 10);
const CODE = "Look at [the notes](notes.md):\n\n```ts\nconst shop = 42;\n```\n\nIt is **blue** now.";

interface Said {
  text: string;
  at: number;
}

function save(where: string, sessionId: string, talk: Said[]): void {
  const lines = talk.map(({ text, at }, index) => {
    const isAsked = index % 2 === 0;
    const content = isAsked ? text : [{ type: "text", text }];
    return {
      ...{ sessionId, cwd: where, gitBranch: "main", isSidechain: false, timestamp: new Date(at).toISOString() },
      ...{ type: isAsked ? "user" : "assistant", uuid: `m${index}`, parentUuid: index ? `m${index - 1}` : null },
      message: { id: `m${index}`, role: isAsked ? "user" : "assistant", model: "claude-old-1", content },
    };
  });
  const place = join(stage.home, ".claude", "projects", claudeProjectKey(where));
  mkdirSync(place, { recursive: true });
  const file = join(place, `${sessionId}.jsonl`);
  writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
  const last = new Date(talk[talk.length - 1].at);
  utimesSync(file, last, last);
}

const long = Array.from({ length: PAIRS }, (_, index) => {
  const at = index < PAIRS - 2 ? FIRST_DAY + index * 1000 : SECOND_DAY + index * 1000;
  const answer = index === PAIRS - 1 ? CODE : `answer ${index}`;
  return [
    { text: index === 0 ? "the long talk" : `question ${index}`, at },
    { text: answer, at },
  ];
}).flat();
save(stray, "11111111-1111-4111-8111-111111111111", long);
save(folder, "22222222-2222-4222-8222-222222222222", [
  { text: "a short talk", at: FIRST_DAY },
  { text: CODE, at: FIRST_DAY },
]);

const list = () => page.getByRole("dialog", { name: "Session" });
const viewer = (name: string) => page.getByRole("dialog", { name, exact: true });
const lens = (name: string) => list().getByRole("button", { name: `Look into the conversation “${name}”` });
const plain = (text: string) => text.replace(/\s+/g, " ").trim();
const clock = (at: number) => plain(new Intl.DateTimeFormat("en", { timeStyle: "short" }).format(at));
async function openList(): Promise<void> {
  await page.getByRole("button", { name: "Conversations of all projects" }).click();
  await list().getByText("Reading conversations…").waitFor({ state: "detached" });
}

it("shows the end of a conversation in the look of the chat, with the time of every message", async () => {
  await openList();
  await lens("the long talk").click();
  const window = viewer("the long talk");
  const log = window.getByRole("log");
  await log.getByText("It is blue now.").waitFor();
  // The keys scroll it at once.
  await until("the focus", () => log.evaluate((box) => document.activeElement === box));
  // Over the list, in the middle, and much larger than a preview.
  const [box, size] = [await window.boundingBox(), await page.evaluate(() => [innerWidth, innerHeight])];
  assert(box);
  expect(box.width).toBeGreaterThan(size[0] * 0.6);
  expect(box.height).toBeGreaterThan(size[1] * 0.7);
  expect(Math.abs(box.x + box.width / 2 - size[0] / 2)).toBeLessThan(2);
  // Formatted, with colours.
  assert.equal(await log.locator("strong", { hasText: "blue" }).count(), 1);
  await until("the colours", async () => (await log.locator(".code__text span[style]").count()) > 0);
  const isAtEnd = () => log.evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight < 60);
  await until("its end", isAtEnd);

  const times = log.locator(".said");
  expect(await times.count()).toBe(await log.locator(".question, .answer").count());
  await times.last().waitFor({ state: "visible" });
  expect(plain(await times.last().innerText())).toBe(clock(SECOND_DAY + (PAIRS - 1) * 1000));
  expect(await log.locator(".day-line").allInnerTexts()).toEqual(["March 2, 2026", "March 3, 2026"]);
  const facts = await window.locator(".facts").innerText();
  for (const fact of [stray, "Claude · claude-old-1", "main"]) expect(facts).toContain(fact);
  await stage.shot("viewer");
  // It is only looked at.
  assert.equal((await stage.call("getState")).tabs.length, 0);
});

it("adds what is before it when the user scrolls up", async () => {
  const log = viewer("the long talk").getByRole("log");
  assert.equal(await log.getByText("the long talk", { exact: true }).count(), 0);
  await until("the beginning", async () => {
    await log.evaluate((box) => box.scrollTo({ top: 0 }));
    return (await log.getByText("the long talk", { exact: true }).count()) > 0;
  });
  assert.equal(await log.locator(".question").count(), PAIRS);
  // In one line, whatever the length of the question.
  const box = await log.locator(".question .said").first().boundingBox();
  assert(box);
  expect(box.width).toBeGreaterThan(2 * box.height);
  expect(await log.locator(".day-line").allInnerTexts()).toEqual(["March 2, 2026", "March 3, 2026"]);
});

it("searches in it, and Esc closes one thing after the other", async () => {
  const window = viewer("the long talk");
  await window.getByText("question 7", { exact: true }).click();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("question 399");
  await window.getByText("1 of 1").waitFor();
  // The marks of a search in the window behind it have another name.
  expect(await page.evaluate(() => ["looked-current", "found"].map((name) => CSS.highlights.has(name)))).toEqual([
    ...[true, false],
  ]);
  await page.keyboard.press("Escape");
  await window.getByRole("searchbox").waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await window.waitFor({ state: "detached" });
  // The list is as it was, with the focus where the user has left it.
  await list().waitFor();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toContain("the long talk");
});

it("goes to the next conversation, and opens a file from there in its project", async () => {
  await lens("the long talk").click();
  const [above, below] = ["The one above it in the list", "The one below it in the list"];
  const first = viewer("the long talk");
  await first.getByText("1 of 2").waitFor();
  assert(await first.getByRole("button", { name: above }).isDisabled());
  // There is no project the file could open in, so it does not look like a link.
  await first.getByText("Look at the notes").waitFor();
  assert.equal(await first.getByRole("link", { name: "the notes" }).count(), 0);
  // The project of the next one is brought back for the file.
  await stage.call("setProjectInactive", project.id, true);
  await first.getByRole("button", { name: below }).click();
  const second = viewer("a short talk");
  await second.getByText("2 of 2").waitFor();
  await second.getByText("It is blue now.").waitFor();
  assert(await second.getByRole("button", { name: below }).isDisabled());
  await second.getByRole("link", { name: "the notes" }).click();
  await until("both dialogs are gone", async () => (await page.locator("dialog[open]").count()) === 0);
  await page.getByRole("heading", { name: "The notes" }).waitFor();
});

it("chooses with the arrows from the search and from the list", async () => {
  await openList();
  const row = (name: string) => list().getByRole("button", { name: new RegExp(`^${name}`) });
  const chosen = async () => (await list().locator(".conversation > [aria-pressed=true]").innerText()).split("\n")[0];
  assert.equal(await chosen(), "the long talk");
  await page.keyboard.press("ArrowUp");
  assert.equal(await chosen(), "the long talk");
  await page.keyboard.press("ArrowDown");
  await until("the next one", async () => (await chosen()) === "a short talk");
  await page.keyboard.press("ArrowUp");
  await until("the one before", async () => (await chosen()) === "the long talk");
  // From a row that has the focus but is not chosen.
  await row("a short talk").focus();
  await page.keyboard.press("ArrowUp");
  await until("the focus", () => row("the long talk").evaluate((one) => document.activeElement === one));
  await page.keyboard.press("Escape");
  await list().waitFor({ state: "detached" });
});

it("hands a conversation over to the agent chosen below the list", async () => {
  const command = `"${process.execPath}" "${join(import.meta.dirname, "fake-acp.mjs")}"`;
  await stage.call("updateSettings", {
    ownAgents: [{ id: "own:33333333-3333-4333-8333-333333333333", name: "Helper", command }],
  });
  await openList();
  await list()
    .getByRole("button", { name: /^a short talk/ })
    .click();
  await list().getByLabel("Agent and account", { exact: true }).selectOption({ label: "Helper" });
  // The magnifier says the same as the button below the list.
  await lens("a short talk").click();
  await viewer("a short talk").getByRole("button", { name: "Hand over…", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await list().getByRole("button", { name: "Hand over…", exact: true }).click();
  const handing = page.getByRole("dialog", { name: "Hand the work over" });
  await handing.locator(".form__site", { hasText: "a short talk" }).waitFor();
  assert.equal(
    await handing.getByRole("combobox", { name: "Agent", exact: true }).locator("option:checked").innerText(),
    "Helper",
  );
  await page.keyboard.press("Escape");
  await handing.waitFor({ state: "detached" });
  await stage.call("updateSettings", { ownAgents: [] });
});

it("goes on with the conversation, and hands it over", async () => {
  await openList();
  await lens("a short talk").click();
  await viewer("a short talk").getByRole("button", { name: "Hand over to another agent…" }).click();
  const handing = page.getByRole("dialog", { name: "Hand the work over" });
  await handing.waitFor();
  assert.equal(await page.locator("dialog[open]").count(), 1);
  await page.keyboard.press("Escape");
  await handing.waitFor({ state: "detached" });

  await openList();
  await lens("a short talk").click();
  await viewer("a short talk").getByRole("button", { name: "Go on", exact: true }).click();
  await until("both dialogs are gone", async () => (await page.locator("dialog[open]").count()) === 0);
  const chat = async () => (await stage.call("getState")).tabs.find(({ kind }) => kind === "chat");
  await until("its tab", async () => (await chat()) !== undefined);
  expect(await chat()).toMatchObject({
    projectId: project.id,
    sessionId: "22222222-2222-4222-8222-222222222222",
  });
  // In a chat the time comes with the pointer.
  const answer = page.getByRole("log").locator(".answer", { hasText: "It is blue now." });
  await answer.waitFor();
  await page.getByRole("textbox", { name: "Message", exact: true }).hover();
  await answer.locator(".said").waitFor({ state: "hidden" });
  await answer.getByText("It is blue now.").hover();
  await answer.locator(".said").waitFor({ state: "visible" });
  expect(plain(await answer.locator(".said").innerText())).toBe(`3/2 ${clock(FIRST_DAY)}`);
  await stage.shot("chat-time");
  // The longest time in English has one line as well: above the button in a narrow window, at its right in a wide one.
  const placed = async (width: number) => {
    await stage.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0].setSize(to, 700), width);
    await until("the window", async () => Math.abs((await page.evaluate(() => window.innerWidth)) - width) < 50);
    return answer.locator(".said").evaluate((time) => {
      const [day, clock] = time.children;
      day.textContent = "12/29";
      clock.textContent = "10:22 PM";
      const items = time.closest(".chat__items") as HTMLElement;
      const button = time.previousElementSibling as HTMLElement;
      const [own, other] = [day.getBoundingClientRect(), clock.getBoundingClientRect()];
      const [all, beside] = [time.getBoundingClientRect(), button.getBoundingClientRect()];
      const middle = all.top + all.height / 2;
      return {
        isOneLine: own.top === other.top && own.right < other.left,
        place: all.left >= beside.right && middle > beside.top && middle < beside.bottom ? "right" : "",
        isAbove: all.bottom <= beside.top + 1,
        over: items.scrollWidth - items.clientWidth,
      };
    });
  };
  expect(await placed(900)).toEqual({ isOneLine: true, place: "", isAbove: true, over: 0 });
  expect(await placed(1900)).toEqual({ isOneLine: true, place: "right", isAbove: false, over: 0 });
  await answer.getByText("It is blue now.").hover();
  await stage.shot("chat-time-wide");
  assert.deepEqual(stage.problems, []);
});
