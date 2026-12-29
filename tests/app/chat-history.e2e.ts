import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeProjectKey } from "../../src/main/env/paths";
import { startStage, until } from "./harness";

const stage = await startStage("chat-history", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project } = stage;
const list = page.getByRole("log");
const first = randomUUID();
const folder = join(stage.home, ".claude", "projects", claudeProjectKey(stage.folder));
const file = join(folder, `${first}.jsonl`);
const words = (text: string) => page.getByText(text, { exact: true });

/** A conversation that was compacted between its parts, with many messages in every one. */
function conversation(parts = ["oldest", "middle", "newest"], sessionId = first): string {
  const lines: object[] = [];
  let parentUuid: string | null = null;
  const add = (type: string, more: object, uuid = randomUUID()) => {
    const timestamp = new Date(Date.UTC(2026, 0, 1, 0, 0, lines.length)).toISOString();
    lines.push({ type, uuid, parentUuid, sessionId, isSidechain: false, timestamp, ...more });
    parentUuid = uuid;
  };
  for (const part of parts) {
    if (part !== parts[0]) {
      parentUuid = null;
      add("system", { subtype: "compact_boundary", content: "" });
      add("user", { isCompactSummary: true, message: { role: "user", content: "a summary nobody has typed" } });
    }
    for (let index = 0; index < 60; index++) {
      add("user", { message: { role: "user", content: `${part} question ${index}` } });
      const content = [{ type: "text", text: `${part} answer ${index}` }];
      add("assistant", { message: { id: randomUUID(), role: "assistant", content } });
    }
  }
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

const toTop = () => list.evaluate((element) => element.scrollTo({ top: 0 }));

it("opens a conversation with what was said since the last compaction", async () => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, conversation());
  await stage.call("openChat", project.id, { sessionId: first });
  await words("newest answer 59").waitFor();
  expect(await words("newest question 0").count()).toBe(1);
  expect(await words("middle answer 59").count()).toBe(0);
});

it("says why older messages cannot be read, and keeps the place when they come", async () => {
  renameSync(file, `${file}.away`);
  await toTop();
  await list.getByText(/^Its file could not be read\. Details: ./).waitFor();
  await toTop();
  const place = async () => (await words("newest question 0").boundingBox())?.y;
  const before = await place();
  assert.ok(before);
  await stage.shot("chat-earlier-failed");
  renameSync(`${file}.away`, file);
  await list.getByRole("button", { name: "Try again" }).click();
  await words("middle answer 59").waitFor();
  expect(Math.abs(((await place()) ?? 0) - before)).toBeLessThan(2);
  await words("The conversation was compacted to free up context.").first().waitFor();
  await stage.shot("chat-earlier");
});

it("goes on to the very beginning while the user scrolls up", async () => {
  await until("the first message", async () => {
    await toTop();
    return (await words("oldest question 0").count()) === 1;
  });
  await until("nothing is left", async () => (await list.getByRole("button", { name: /earlier/ }).count()) === 0);
  const text = await list.innerText();
  const found = [...text.matchAll(/(oldest|middle|newest) (question|answer) \d+/g)].map(([one]) => one);
  expect(found).toHaveLength(360);
  expect(new Set(found).size).toBe(360);
  expect([found[0], found[120], found.at(-1)]).toEqual(["oldest question 0", "middle question 0", "newest answer 59"]);
  expect(text).not.toContain("a summary nobody has typed");
});

it("has them all after the window was loaded anew, and goes on at the end", async () => {
  await page.reload();
  await words("oldest question 0").waitFor();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("and now");
  await field.press("Enter");
  await until("the answer", async () => (await list.innerText()).includes("got: and now"));
});

it("keeps the place also when the last part comes and nothing is left above it", async () => {
  const second = randomUUID();
  const other = join(folder, `${second}.jsonl`);
  writeFileSync(other, conversation(["before", "since"], second));
  await stage.call("openChat", project.id, { sessionId: second });
  await words("since answer 59").waitFor();
  renameSync(other, `${other}.away`);
  await toTop();
  await list.getByText(/^Its file could not be read\. Details: ./).waitFor();
  await toTop();
  renameSync(`${other}.away`, other);
  // Where the message is in every frame until the older ones have been there for a while.
  const places = list.evaluate(async (element) => {
    const found = [...element.querySelectorAll(".question__text")].find(
      (one) => one.textContent === "since question 0",
    );
    const seen: number[] = [];
    for (let frame = 0; frame < 60; frame++) {
      seen.push(Math.round(found?.getBoundingClientRect().y ?? 0));
      await new Promise((done) => setTimeout(done, 15));
    }
    return seen;
  });
  await list.getByRole("button", { name: "Try again" }).click();
  const seen = await places;
  expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(2);
  expect(await words("before question 0").count()).toBe(1);
  expect(await list.locator(".chat__earlier").count()).toBe(0);
  assert.deepEqual(stage.problems, []);
});
