import assert from "node:assert/strict";
import { afterAll, describe, expect, it } from "vitest";
import { by, LINUX, PNG, startStage, until } from "./harness";

// The only file that uses the clipboard. The user's text is put back at the end.
const stage = await startStage("input");
const { app, page, project } = stage;
const PICTURE = by(/\/mnt\/c\/\S+\.png/, /\/tmp\/\S+\.png/);
const readClipboard = () => app.evaluate(({ clipboard }) => clipboard.readText());
const writeClipboard = (text: string) => app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);

const clipboardBefore = await readClipboard();
afterAll(() => writeClipboard(clipboardBefore));

// First the line editor of the shell itself; the input field has its own tests at the end.
await stage.call("updateSettings", { commandField: false });
const tab = await stage.openShell(project, LINUX);

it("Ctrl+V pastes one line at once", async () => {
  await writeClipboard("echo pasted-$((40+2))");
  await page.keyboard.press("Control+KeyV");
  await page.keyboard.press("Enter");
  await until("the command ran", async () => (await stage.output(tab)).includes("pasted-42"));
});

it("a key right after Ctrl+V does not overtake a text that comes late", async () => {
  await app.evaluate(({ clipboard }) => {
    const { readText } = clipboard;
    clipboard.readText = (() => {
      clipboard.readText = readText;
      return new Promise((done) => setTimeout(done, 700, "echo late-$((4+5))"));
    }) as never;
  });
  await page.keyboard.press("Control+KeyV");
  await page.keyboard.type("0");
  await page.keyboard.press("Enter");
  await until("the command ran", async () => (await stage.output(tab)).includes("late-90"));
});

it("several lines need a confirmation in a shell", async () => {
  await writeClipboard("echo one-$((1+1))\necho two-$((1+1))\n");
  await page.keyboard.press("Control+KeyV");
  const question = page.getByRole("heading", { name: "Lines to paste: 2. Paste them?" });
  await question.waitFor();
  await stage.shot("paste");
  await page.keyboard.press("Escape");
  await question.waitFor({ state: "detached" });
  expect(await stage.output(tab)).not.toMatch(/one-/);

  await page.keyboard.press("Control+KeyV");
  await question.waitFor();
  await page.keyboard.press("Enter");
  await question.waitFor({ state: "detached" });
  await page.keyboard.press("Enter");
  await until("both commands ran", async () => /one-2[\s\S]*two-2/.test(await stage.output(tab)));
});

it("several lines go into a shell at once if the user wants no question", async () => {
  await stage.call("updateSettings", { pasteWarning: false });
  await writeClipboard("echo five-$((2+3))\necho six-$((3+3))\n");
  await page.keyboard.press("Control+KeyV");
  await until("the lines", async () => (await stage.output(tab)).includes("echo six-"));
  assert.equal(await page.locator(".modal").count(), 0);
  await page.keyboard.press("Enter");
  await until("both commands ran", async () => /five-5[\s\S]*six-6/.test(await stage.output(tab)));
  await stage.call("updateSettings", { pasteWarning: true });
});

it("several lines go to a running program without a question", async () => {
  await stage.type("cat");
  await until("cat works", async () => (await stage.tabState(tab)) === "working");
  await writeClipboard("first\nsecond\n");
  await page.keyboard.press("Control+KeyV");
  await until("cat repeats them", async () => (await stage.output(tab)).split("second").length > 2);
  assert.equal(await page.locator(".modal").count(), 0);
});

it("Ctrl+C interrupts without a selection and copies with one", async () => {
  // Here only the keys copy; a selection that copies by itself is what every other test has.
  await stage.call("updateSettings", { copyOnSelect: false });
  await page.keyboard.press("Control+KeyC");
  await until("cat is interrupted", async () => (await stage.tabState(tab)) === "idle");

  await stage.type("clear; echo copy-this-line");
  await until("the line is printed", async () => (await stage.output(tab)).includes("\ncopy-this-line"));
  const box = await page.locator(".terminal-view:not([hidden]) .xterm-screen").boundingBox();
  assert(box);
  await until("the line is copied", async () => {
    await page.mouse.click(box.x + 20, box.y + 8, { clickCount: 3 });
    await page.keyboard.press("Control+KeyC");
    return (await readClipboard()).trim() === "copy-this-line";
  });
  // The line is on the screen now, and only the selection is left out of what copied it.
  await writeClipboard("before");
  await page.mouse.click(box.x + 20, box.y + 8, { clickCount: 3 });
  await page.waitForTimeout(500);
  expect(await readClipboard()).toBe("before");
  await stage.call("updateSettings", { copyOnSelect: true });
});

it("a program writes the clipboard but cannot read it", async () => {
  await stage.type("printf '\\e]52;c;%s\\a' $(printf 'из программы' | base64)");
  await until("the text is in the clipboard", async () => (await readClipboard()) === "из программы");
  await stage.type("printf '\\e]52;c;?\\a'; read -rt 1 answer; echo \"answer=[$answer]\"");
  await until("no answer", async () => (await stage.output(tab)).includes("answer=[]"));
});

it("an image in the clipboard becomes a path", async () => {
  await app.evaluate(async ({ clipboard, ClipboardItem }, base64) => {
    const bytes = Buffer.from(base64, "base64");
    await clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  }, PNG);
  await page.keyboard.type("head -c4 ");
  await page.keyboard.press("Control+KeyV");
  await until("the path is pasted", async () => PICTURE.test((await stage.output(tab)).replace(/\r?\n/g, "")));
  await stage.type(" | tail -c3; rm $_ 2>/dev/null");
  await until("the file is a PNG", async () => /\nPNG/.test(await stage.output(tab)));
});

it("finds text in the output", async () => {
  await page.keyboard.press("Control+Shift+KeyF");
  await page.keyboard.type("copy-this-line");
  await page.waitForTimeout(100);
  assert.equal(await page.getByText("Not found").count(), 0);
  await page.keyboard.type("-nowhere");
  await page.getByText("Not found").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("searchbox").waitFor({ state: "detached" });
});

it("copies what is selected with the mouse and says so", async () => {
  await stage.type("clear; echo select-this-line");
  await until("the line is printed", async () => (await stage.output(tab)).includes("\nselect-this-line"));
  await writeClipboard("before");
  const box = await page.locator(".terminal-view:not([hidden]) .xterm-screen").boundingBox();
  assert(box);
  const notice = page.locator(".notice--shown");
  await notice.waitFor({ state: "detached" });
  await page.mouse.click(box.x + 20, box.y + 8);
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(await readClipboard(), "before", "a click selects nothing");
  assert.equal(await notice.count(), 0);

  await page.mouse.move(box.x + 1, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 8, { steps: 5 });
  assert.equal(await readClipboard(), "before", "the button is still pressed");
  // The button may be released outside of the terminal.
  await page.mouse.move(box.x + 300, 5, { steps: 3 });
  await page.mouse.move(box.x + 300, box.y + 8, { steps: 3 });
  await page.mouse.up();
  await notice.getByText("Copied").waitFor();
  assert.equal((await readClipboard()).trim(), "select-this-line");
  await stage.shot("copied");
  await notice.waitFor({ state: "detached" });
});

// With the old encoding of the mouse (without 1006) the terminal keeps the selection when a program gets a click.
it.each(["1000;1002", "1000;1002;1006"])("copies with Shift while a program uses the mouse: %s", async (modes) => {
  await stage.type(`clear; printf '\\e[?${modes}h'; echo shift-this-line; cat > /dev/null`);
  await until("the line is printed", async () => (await stage.output(tab)).includes("\nshift-this-line"));
  await until("cat works", async () => (await stage.tabState(tab)) === "working");
  await writeClipboard("before");
  const box = await page.locator(".terminal-view:not([hidden]) .xterm-screen").boundingBox();
  assert(box);
  const notice = page.locator(".notice--shown");
  await notice.waitFor({ state: "detached" });
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + 1, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 300, box.y + 8, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await notice.waitFor();
  assert.equal((await readClipboard()).trim(), "shift-this-line");
  await notice.waitFor({ state: "detached" });

  await writeClipboard("newer");
  await page.mouse.click(box.x + 40, box.y + 60);
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(await readClipboard(), "newer", "a click for the program copies nothing");
  assert.equal(await notice.count(), 0);
  await until("cat is interrupted", async () => {
    // With a selection the first press only copies it.
    await page.keyboard.press("Control+KeyC");
    await new Promise((done) => setTimeout(done, 200));
    return (await stage.tabState(tab)) === "idle";
  });
  await stage.type("printf '\\e[?1000l\\e[?1002l\\e[?1006l'");
});

describe("with the input field", () => {
  const view = page.locator(".terminal-view--current:not([hidden])");
  const text = async () => (await stage.field()).inputValue();

  /** The middle of the last line with output; the output moves for a moment when a command begins and ends. */
  async function lastLine(rowsBelow: number): Promise<{ x: number; y: number }> {
    const bottom = async () => {
      const field = await view.locator(".command-field").boundingBox();
      const area = await view.locator(".terminal-view__host").boundingBox();
      assert(area);
      return { x: area.x, y: field ? field.y : area.y + area.height };
    };
    await new Promise((done) => setTimeout(done, 400));
    const { x, y } = await bottom();
    return { x, y: y - 18 * rowsBelow - 9 };
  }

  async function select({ x, y }: { x: number; y: number }): Promise<void> {
    await page.mouse.move(x + 1, y);
    await page.mouse.down();
    await page.mouse.move(x + 300, y, { steps: 5 });
    await page.mouse.up();
  }

  it("takes several lines without a question and runs them only with Enter", async () => {
    await stage.call("updateSettings", { commandField: true });
    await (await stage.field()).focus();
    await page.keyboard.press("Control+KeyC");
    await until("an empty field", async () => (await text()) === "");
    await writeClipboard("echo three-$((1+2))\r\necho four-$((2+2))");
    await page.keyboard.press("Control+KeyV");
    await until("both lines", async () => (await text()) === "echo three-$((1+2))\necho four-$((2+2))");
    assert.equal(await page.locator(".modal").count(), 0);
    expect(await stage.output(tab)).not.toContain("three-3");
    await page.keyboard.press("Enter");
    await until("both commands ran", async () => /three-3\s+four-4/.test(await stage.output(tab)));
  });

  it("takes an image as a path", async () => {
    await (await stage.field()).focus();
    await app.evaluate(async ({ clipboard, ClipboardItem }, base64) => {
      const bytes = Buffer.from(base64, "base64");
      await clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
    }, PNG);
    await page.keyboard.press("Control+KeyV");
    await until("the path", async () => new RegExp(`^${PICTURE.source}$`).test((await text()).trim()));
    await page.keyboard.press("Escape");
    // Enter and the next command come at once, but the path takes its time.
    await app.evaluate(({ clipboard }) => {
      const { read } = clipboard;
      clipboard.read = (async () => {
        clipboard.read = read;
        await new Promise((done) => setTimeout(done, 700));
        return clipboard.read();
      }) as never;
    });
    await page.keyboard.type("echo path''of ");
    await page.keyboard.press("Control+KeyV");
    await page.keyboard.press("Enter");
    await page.keyboard.type("echo typed''ahead");
    await page.keyboard.press("Enter");
    const ran = new RegExp(`pathof ${PICTURE.source}`);
    await until("the command with the path", async () =>
      ran.test((await stage.output(tab)).replace(/\r?\n(?!pathof)/g, "")),
    );
    await until("the next command", async () => (await stage.output(tab)).includes("typedahead"));
    await stage.field();
  });

  it("copies from the field with Ctrl+C and from the output with the mouse", async () => {
    await (await stage.field()).focus();
    await page.keyboard.type("in the field");
    await page.keyboard.press("Control+KeyA");
    await page.keyboard.press("Control+KeyC");
    await until("the text of the field", async () => (await readClipboard()) === "in the field");
    await page.keyboard.press("Escape");
    await stage.type("clear; echo above-the-field");
    await until("the line is printed", async () => (await stage.output(tab)).includes("\nabove-the-field"));
    await stage.field();
    await select(await lastLine(0));
    await until("the line is copied", async () => (await readClipboard()).trim() === "above-the-field");
    await page.keyboard.type("typed on");
    await until("the keys go to the field", async () => (await text()) === "typed on");
    await page.keyboard.press("Escape");
  });

  it("copies with Shift while a program uses the mouse, and Ctrl+C ends the program", async () => {
    await stage.type("clear; printf '\\e[?1000;1002;1006h'; echo under-the-mouse; cat > /dev/null");
    await until("cat works", async () => (await stage.tabState(tab)) === "working");
    const line = await lastLine(1);
    await page.keyboard.down("Shift");
    await select(line);
    await page.keyboard.up("Shift");
    await until("the line is copied", async () => (await readClipboard()).trim() === "under-the-mouse");
    // Into the empty area above the output: the keys still belong to the program.
    await page.mouse.click(line.x + 200, line.y - 300);
    await until("cat is interrupted", async () => {
      await page.keyboard.press("Control+KeyC");
      await new Promise((done) => setTimeout(done, 200));
      return (await stage.tabState(tab)) === "idle";
    });
    await stage.field();
    await stage.type("printf '\\e[?1000;1002;1006l'");
  });
});
