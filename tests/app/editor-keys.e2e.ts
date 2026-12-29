import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { startStage, until } from "./harness";

/** The keys of the editor in the real window: what the browser does itself, and what the app does instead. */
const stage = await startStage("editor-keys");
const { project, folder } = stage;
const rows = Array.from({ length: 200 }, (_, row) => `  row${row + 1};`);
writeFileSync(join(folder, "keys.ts"), rows.join("\n"));
await stage.call("openFile", project.id, "keys.ts");
await stage.page.getByRole("button", { name: "Edit", exact: true }).click();
const field = stage.page.getByRole("textbox", { name: "Text of the file keys.ts" });
await field.waitFor();

const press = async (...keys: string[]) => {
  for (const key of keys) await stage.page.keyboard.press(key);
};
const type = (text: string) => stage.page.keyboard.type(text);
/** The first rows with `|` at both ends of the selection. */
const start = (count: number) =>
  field.evaluate((element, wanted) => {
    const { value, selectionStart: from, selectionEnd: to } = element as HTMLTextAreaElement;
    const end = from === to ? "" : "|";
    const marked = `${value.slice(0, from)}|${value.slice(from, to)}${end}${value.slice(to)}`;
    return marked.split("\n").slice(0, wanted).join("\n");
  }, count);
const caretRow = () =>
  field.evaluate((element) => {
    const { value, selectionEnd } = element as HTMLTextAreaElement;
    return value.slice(0, selectionEnd).split("\n").length;
  });
const hasFocus = () => field.evaluate((element) => element === document.activeElement);
/** Whether the row of the caret can be seen. */
const isShown = async () => {
  const row = await caretRow();
  return stage.page.evaluate((number) => {
    const box = document.querySelectorAll(".editor__look > li")[number - 1].getBoundingClientRect();
    const view = document.querySelector(".file-view__content")?.getBoundingClientRect();
    // The browser itself shows the letters and not always the space under them.
    return !!view && box.top >= view.top - 6 && box.bottom <= view.bottom + 6;
  }, row);
};

it("moves the selected rows with Tab and Shift+Tab and stays in the text", async () => {
  await press("Control+Home", "Shift+ArrowDown", "Shift+ArrowDown", "Tab");
  expect(await start(3)).toBe("|    row1;\n    row2;\n|  row3;");
  await press("Shift+Tab", "Shift+Tab");
  expect(await start(3)).toBe("|row1;\nrow2;\n|  row3;");
  // Nothing is left to move, and the focus still does not go anywhere.
  await press("Shift+Tab");
  expect(await start(3)).toBe("|row1;\nrow2;\n|  row3;");
  expect(await hasFocus()).toBe(true);
  await press("Control+Z", "Control+Z", "Control+Z");
  expect((await field.inputValue()).startsWith("  row1;\n  row2;\n")).toBe(true);
  await press("Control+Y");
  expect((await field.inputValue()).startsWith("    row1;\n    row2;\n")).toBe(true);
  await press("Control+Shift+Z", "Control+Z", "Control+Z");
  expect(await field.inputValue()).toBe(rows.join("\n"));
});

it("goes to the first letter with Home and by what is shown with PageDown", async () => {
  await press("Control+Home", "End", "Home");
  expect(await start(1)).toBe("  |row1;");
  await press("Home");
  expect(await start(1)).toBe("|  row1;");
  await press("End", "Shift+Home");
  expect(await start(1)).toBe("  |row1;|");
  await press("Control+Home", "PageDown");
  const page = await caretRow();
  expect(page).toBeGreaterThan(10);
  expect(page).toBeLessThan(80);
  expect(await isShown()).toBe(true);
  await press("Shift+PageDown");
  expect(await caretRow()).toBe(2 * page - 1);
  expect(await isShown()).toBe(true);
  await press("PageUp", "PageUp", "PageUp");
  expect(await start(1)).toBe("|  row1;");
  await press("Control+End");
  expect(await caretRow()).toBe(200);
  await until("the end is shown", isShown);
});

it("moves, copies, deletes and comments rows", async () => {
  await press("Control+Home", "Alt+ArrowDown");
  expect(await start(3)).toBe("  row2;\n|  row1;\n  row3;");
  await press("Alt+ArrowUp", "Shift+Alt+ArrowDown");
  expect(await start(3)).toBe("  row1;\n|  row1;\n  row2;");
  await press("Control+Shift+K", "Control+Home", "Control+/");
  expect(await start(2)).toBe("|  // row1;\n  row2;");
  await press("Control+/", "Control+]", "Control+[", "Control+Enter");
  expect(await start(3)).toBe("  row1;\n  |\n  row2;");
  await press("Backspace");
  expect(await start(3)).toBe("  row1;\n|\n  row2;");
  await press("Control+Shift+K");
  expect(await field.inputValue()).toBe(rows.join("\n"));
});

it("copies and cuts the whole row without a selection", async () => {
  // Events of the page itself: the clipboard of the user is not touched.
  const send = (name: string, text = "") =>
    field.evaluate(
      (element, [kind, data]) => {
        const clipboardData = new DataTransfer();
        if (data) clipboardData.setData("text/plain", data);
        element.dispatchEvent(new ClipboardEvent(kind, { clipboardData, bubbles: true, cancelable: true }));
        return clipboardData.getData("text/plain");
      },
      [name, text] as const,
    );
  await press("Control+Home", "ArrowRight");
  const cut = await send("cut");
  expect(cut).toBe("  row1;\n");
  expect(await start(1)).toBe(" | row2;");
  // Windows gives the text back with its own line ends.
  await send("paste", cut.replace("\n", "\r\n"));
  expect(await start(2)).toBe("  row1;\n | row2;");
  expect(await field.inputValue()).toBe(rows.join("\n"));
});

it("finds, goes on with F3 and replaces", async () => {
  const find = stage.page.getByRole("searchbox", { name: "Find" });
  const bar = stage.page.locator(".search-bar");
  await press("Control+Home", "Control+F");
  await find.waitFor();
  // The word at the caret is taken only if there is one.
  expect(await find.inputValue()).toBe("");
  await find.fill("ROW19");
  await bar.getByText("1 of 11").waitFor();
  expect(await caretRow()).toBe(19);
  await press("Enter");
  await bar.getByText("2 of 11").waitFor();
  expect(await caretRow()).toBe(190);
  await until("the match is shown", isShown);
  const marks = () =>
    stage.page.evaluate(() => ["found", "found-current"].map((name) => CSS.highlights.get(name)?.size));
  await until("the marks", async () => (await marks()).join() === "10,1");
  await stage.shot("editor-find");
  await press("Shift+Enter", "Shift+F3");
  await bar.getByText("11 of 11").waitFor();
  await bar.getByRole("button", { name: "Match case" }).click();
  await bar.getByText("Not found").waitFor();
  await bar.getByRole("button", { name: "Match case" }).click();
  await find.press("Escape");
  await bar.waitFor({ state: "detached" });
  expect(await hasFocus()).toBe(true);
  expect(await marks()).toEqual([undefined, undefined]);

  await press("Control+H");
  await find.fill("row20");
  const by = stage.page.getByRole("textbox", { name: "Replace with" });
  await by.fill("line");
  await by.press("Enter");
  await until("one is replaced", async () => (await field.inputValue()).includes("\n  line"));
  // The next Enter goes on, so the focus has stayed here.
  expect(await by.evaluate((element) => element === document.activeElement)).toBe(true);
  await bar.getByRole("button", { name: "Replace all" }).click();
  expect(await field.inputValue()).not.toContain("row20");
  await by.press("Escape");
  await press("Control+Z", "Control+Z");
  expect(await field.inputValue()).toBe(rows.join("\n"));
});

it("goes to a line, and out of the text only when Tab is told to", async () => {
  await press("Control+G");
  const input = stage.page.getByRole("textbox", { name: "Go to line (1–200)" });
  await input.fill("150");
  await press("Enter");
  expect(await hasFocus()).toBe(true);
  expect(await caretRow()).toBe(150);
  await until("the row is shown", isShown);
  await press("Shift+End", "Escape");
  expect(await hasFocus()).toBe(true);
  await type("!");
  expect((await field.inputValue()).split("\n")[149]).toBe("  row150;!");
  await press("Backspace", "Control+M", "Shift+Tab");
  expect(await hasFocus()).toBe(false);
  await field.focus();
  await press("Control+M", "Shift+Tab");
  expect(await hasFocus()).toBe(true);
});

it("reports no defects of the page", () => {
  expect(stage.problems).toEqual([]);
});
