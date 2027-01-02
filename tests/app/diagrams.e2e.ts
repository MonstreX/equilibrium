import type { Frame } from "playwright-core";
import { beforeAll, expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { signedIn } from "./browsing";
import { startStage, until } from "./harness";

const stage = await startStage("diagrams", signedIn);
const { page } = stage;
let chat: Tab;

const diagrams = page.locator(".diagram");
const last = diagrams.last();
const block = (code: string) => `\`\`\`mermaid\n${code}\n\`\`\``;

async function answer(text: string): Promise<void> {
  const before = await page.getByText("did answer", { exact: true }).count();
  await stage.call("chatSend", chat.id, { text: `answer ${text}`, images: [] });
  await until("the answer", async () => (await page.getByText("did answer", { exact: true }).count()) > before);
}
const frameOf = (one = last): Promise<Frame> =>
  until("the frame", async () => (await one.locator("iframe").elementHandle())?.contentFrame());
/** What is written in the drawing, once it is there. */
async function drawn(one = last): Promise<string> {
  const frame = await frameOf(one);
  return until("the drawing", () => frame.evaluate(() => document.querySelector("#drawing svg")?.textContent));
}
const heightOf = async (one = last) => (await one.locator(".diagram__drawing").boundingBox())?.height ?? 0;
const settledAt = (least: number) => until("its height", async () => (await heightOf()) > least);

beforeAll(async () => {
  chat = await stage.call("openChat", stage.project.id, {});
});

const FLOW = `flowchart TD
  A[Запрос клиента] --> B{Есть в кэше?}
  B -->|да| C[Вернуть сразу]
  B -->|нет| D[(База данных)]
  D --> C
  subgraph Сервер
    B
    D
  end`;

it("draws a diagram of an answer as high as it is, and the end stays in view", async () => {
  await answer(`Before.\n\n${block(FLOW)}\n\nAfter.`);
  expect(await drawn()).toMatch(/Запрос клиента[\s\S]*Сервер|Сервер[\s\S]*Запрос клиента/);
  await settledAt(300);
  await until("the end", () =>
    page.locator(".chat__items").evaluate((list) => list.scrollHeight - list.scrollTop - list.clientHeight < 2),
  );
  await stage.shot("diagram-flow");
});

it("draws other kinds, too", async () => {
  await answer(block("sequenceDiagram\n  Программа->>Agent: сообщение\n  Agent-->>Программа: ответ"));
  expect(await drawn()).toContain("сообщение");
  await answer(block("gantt\n  dateFormat YYYY-MM-DD\n  section Чат\n  Элемент :a1, 2027-01-02, 2d"));
  expect(await drawn()).toContain("Элемент");
  await answer(block('pie title Языки\n  "TS" : 70\n  "CSS" : 30'));
  expect(await drawn()).toContain("Языки");
  // A click at a button that still moves would scroll the end of the conversation out of view.
  await settledAt(300);
});

it("shows and copies the code, and the drawing large", async () => {
  await last.getByRole("button", { name: "Show the code" }).click();
  const code = page.locator(".code", { hasText: "pie title" }).last();
  await code.locator(".code__text").waitFor();
  await code.getByRole("button", { name: "Show the diagram" }).click();
  expect(await drawn()).toContain("Языки");
  await settledAt(300);
  expect(await last.getByRole("button", { name: "Copy" }).count()).toBe(1);
  await last.getByRole("button", { name: "Show large" }).click();
  const dialog = page.getByRole("dialog", { name: "Diagram" });
  const frame = await until("the large frame", async () =>
    (await dialog.locator("iframe").elementHandle())?.contentFrame(),
  );
  await until("the large drawing", () =>
    frame.evaluate(() => (document.querySelector("#drawing svg")?.getBoundingClientRect().height ?? 0) > 400),
  );
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
});

it("shows the code of a diagram with a mistake, and says so", async () => {
  await answer(block("flowchart TD\n  A[no end --> B"));
  await last.getByText("This diagram has a mistake").waitFor();
  expect(await last.locator(".code__text").textContent()).toContain("A[no end");
  await answer(block("something else"));
  await last.getByText("This diagram has a mistake").waitFor();
});

it("runs nothing that stands in a diagram", async () => {
  const evil = `%%{init: {"securityLevel":"loose","htmlLabels":true}}%%
flowchart TD
  A["<img src=x onerror='window.ran=1'><script>window.ran=1</script><b onclick='window.ran=1'>x</b>"] --> B
  click B "javascript:window.ran=1"`;
  await answer(block(evil));
  expect(await drawn()).toContain("B");
  const frame = await frameOf();
  const left = () =>
    document.querySelectorAll("#drawing script, #drawing img, #drawing iframe, #drawing [onclick], #drawing [onerror]")
      .length;
  expect(await frame.evaluate(left)).toBe(0);
  expect(
    await frame.evaluate(() => [...document.querySelectorAll("a")].some((a) => /script:/i.test(a.outerHTML))),
  ).toBe(false);
  expect(await frame.evaluate(() => "ran" in window)).toBe(false);
});

it("draws one that comes just below what the user reads, and leaves them there", async () => {
  const list = page.locator(".chat__items");
  await answer(`${"Some text.\n\n".repeat(20)}`);
  const read = await list.evaluate((element) => {
    element.scrollTop -= 200;
    return element.scrollTop;
  });
  await answer(block("flowchart TD\n  A --> B --> C --> D --> E"));
  await settledAt(300);
  expect(await list.evaluate((element) => element.scrollTop)).toBe(read);
  await list.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
});

it("keeps the place of those out of sight without running them", async () => {
  const first = diagrams.first();
  const before = await heightOf(first);
  await answer(`${"Much text.\n\n".repeat(120)}`);
  await until("the first one at rest", async () => (await first.locator("iframe").count()) === 0);
  expect(await heightOf(first)).toBe(before);
  await first.scrollIntoViewIfNeeded();
  expect(await drawn(first)).toContain("Запрос клиента");
  expect(stage.problems).toEqual([]);
});
