import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeProjectKey } from "../../src/main/env/paths";
import { CMD, startStage, until } from "./harness";

const stage = await startStage("long-chat");
const { page, folder, project } = stage;

const TEXT = `Look at [the notes](notes.md):

- one **bold** thing
- another \`thing\` in \`src/main/app.ts\`

\`\`\`ts
const shop = 42;
function sell(one: number) {
  return one * shop;
}
\`\`\`

| a | b |
|---|---|
| 1 | 2 |

It is blue now, and the rest of the words stands here to fill some lines of the answer as a real one does.`;

/** A conversation of Claude as its own program saves it. */
function save(sessionId: string, rounds: number): void {
  const lines: object[] = [];
  let parentUuid: string | null = null;
  const add = (type: string, content: unknown, at: number) => {
    const uuid = `${sessionId}-${lines.length}`;
    lines.push({
      ...{ sessionId, cwd: folder, gitBranch: "main", isSidechain: false, timestamp: new Date(at).toISOString() },
      ...{ type, uuid, parentUuid },
      message: { id: uuid, role: type, model: "claude-old-1", content },
    });
    parentUuid = uuid;
  };
  for (let round = 0; round < rounds; round++) {
    const at = Date.UTC(2026, 2, 2, 8) + round * 60_000;
    add("user", round === 0 ? "a long talk" : `question ${round}`, at);
    for (let step = 0; step < 4; step++) {
      const id = `t${round}-${step}`;
      add("assistant", [{ type: "tool_use", id, name: "Bash", input: { command: `ls ${id}` } }], at);
      add("user", [{ type: "tool_result", tool_use_id: id, content: "a line of output\n".repeat(200) }], at);
    }
    add("assistant", [{ type: "text", text: `${TEXT} ${round}` }], at);
  }
  const place = join(stage.home, ".claude", "projects", claudeProjectKey(folder));
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, `${sessionId}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

/** What the signs of waiting have said since the last look: some are there only for a moment. */
await page.evaluate(() => {
  const said = new Set<string>();
  Object.assign(window, { said });
  const look = () => {
    for (const one of document.querySelectorAll(".loading > :nth-child(2), .agent-starts"))
      said.add(one.textContent ?? "");
  };
  new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
});
const waitedFor = () =>
  page.evaluate(() => {
    const { said } = window as unknown as { said: Set<string> };
    const all = [...said];
    said.clear();
    return all;
  });

it("says that a terminal starts until its shell writes something", async () => {
  await stage.call("openTerminal", project.id, { shell: CMD });
  const said: string[] = [];
  await until("the terminal", async () => said.push(...(await waitedFor())) > 0);
  await page.locator(".loading").waitFor({ state: "detached" });
  expect(said).toEqual(["Starting the terminal…"]);
  // So does the shell that takes the place of one that has ended.
  await page.keyboard.type("exit");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Start again", exact: true }).click();
  await until("the next terminal", async () => (await waitedFor()).includes("Starting the terminal…"));
  await page.locator(".loading").waitFor({ state: "detached" });
});

it("says that an agent starts, over the end of the conversation and without moving it", async () => {
  const { id } = await stage.call("openChat", project.id, {});
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("one");
  await page.keyboard.press("Enter");
  await until("the agent rests", async () => (await stage.call("getTabStates"))[id] === "idle");
  await waitedFor();
  // The last lines of the answer may reach the window a moment after the agent has come to rest.
  const place = () => page.locator(".answer").boundingBox();
  let before = await place();
  await until("the whole answer", async () => {
    await page.waitForTimeout(300);
    const earlier = before;
    before = await place();
    return before?.height === earlier?.height;
  });
  await stage.call("chatRestart", id);
  await until("the sign", async () => (await waitedFor()).includes("Starting the agent…"));
  expect(await page.locator(".answer").boundingBox()).toEqual(before);
  await page.locator(".agent-starts").waitFor({ state: "detached" });
});

it("types as quickly in a long conversation as in a short one", async () => {
  const sessionId = "22222222-2222-4222-8222-222222222222";
  save(sessionId, 400);
  await stage.call("openChat", project.id, { sessionId });
  const answer = page.locator(".answer").last();
  await answer.waitFor({ timeout: 60_000 });
  await page.locator(".agent-starts").waitFor({ state: "detached" });
  // The agent may have been quicker than the conversation.
  expect((await waitedFor())[0]).toBe("Opening the conversation…");
  expect(await page.locator(".loading").count()).toBe(0);
  const elements = await page.evaluate(() => document.querySelectorAll("*").length);
  expect(elements).toBeGreaterThan(10_000);
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.click();
  await page.waitForTimeout(1500);
  const session = await page.context().newCDPSession(page);
  /** How many elements the browser has worked out the styles of, at each time. */
  const restyled: number[] = [];
  session.on("Tracing.dataCollected", ({ value }) => {
    for (const { name, args } of value as unknown as { name: string; args: { elementCount?: number } }[])
      if (name === "UpdateLayoutTree") restyled.push(args.elementCount ?? 0);
  });
  await session.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline"] },
  });
  const words = "some words that are typed here";
  // The core saves the text meanwhile and tells of it.
  await page.keyboard.type(words, { delay: 40 });
  await page.waitForTimeout(800);
  await page.keyboard.press("Enter");
  await until("the answer", async () => (await answer.innerText()).includes(words));
  const done = new Promise((end) => session.once("Tracing.tracingComplete", end));
  await session.send("Tracing.end");
  await done;
  expect(restyled.length).toBeGreaterThan(words.length);
  // Once for the whole page is about 100 ms here, and it froze the field with every letter and every news of the core.
  expect(Math.max(...restyled)).toBeLessThan(elements / 10);
});
