import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Tab } from "../../src/shared/types";
import { by, ownPrompt, startStage, until } from "./harness";

const stage = await startStage("field");

const fieldText = async () => (await stage.field()).inputValue();
const promptText = () => stage.page.locator(".terminal-view--current:not([hidden]) .command-field__prompt").innerText();
const press = (keys: string) => stage.page.keyboard.press(keys);
const shownFields = () => stage.page.locator(".terminal-view:not([hidden]) .command-field:not([hidden])").count();

async function shownTab(): Promise<Tab> {
  const { tabs, activeTabs, activeProjectId } = await stage.call("getState");
  return tabs.find(({ id }) => id === activeTabs[activeProjectId ?? ""]) as Tab;
}

/** Runs a line and waits until the shell has shown the text. */
async function run(tab: Tab, text: string, shows: string): Promise<void> {
  await (await stage.field()).focus();
  await stage.type(text);
  await until(`${text} shows ${shows}`, async () => (await stage.output(tab)).includes(shows));
  await stage.field();
}

for (const shell of by(["powershell", "gitbash", "wsl"], ["linux"])) {
  const isPowershell = shell === "powershell";

  it(`takes commands for ${shell} and shows its prompt`, async () => {
    const isSecond = shell === "wsl" || shell === "linux";
    const project = isSecond ? stage.linuxProject : stage.project;
    const tab = await stage.openShell(project, isSecond ? project.env : shell);
    await stage.showTab(tab);
    await until("the prompt", async () => /[>$]\s*$/.test(await promptText()));
    if (isPowershell) expect(await promptText()).toContain(`PS ${stage.folder}>`);
    await run(tab, "echo one-привет", "one-привет");

    // Several lines, and nothing in them is taken for a key.
    await stage.page.keyboard.type("echo first");
    await press("Shift+Enter");
    await stage.page.keyboard.type(isPowershell ? "echo (1+1)" : "echo $((1+1))");
    await stage.shot(`field-${shell}`);
    await press("Enter");
    await until("both lines", async () => /first\s+2\s/.test(await stage.output(tab)));
    await stage.field();

    // A new folder, a new prompt.
    if (!isSecond) mkdirSync(join(stage.folder, "sub"), { recursive: true });
    await run(tab, isSecond ? "mkdir -p sub; cd sub" : "cd sub", "sub");
    await until("the new prompt", async () => {
      const lines = await stage.page.locator(".terminal-view--current:not([hidden]) .command-field").innerText();
      return /sub/.test(lines);
    });
  });

  it(`goes through the history of ${shell}`, async () => {
    await (await stage.field()).focus();
    await stage.page.keyboard.type("not yet");
    await press("ArrowUp");
    await until("the last command", async () => /cd sub$/.test(await fieldText()));
    await press("ArrowDown");
    expect(await fieldText()).toBe("not yet");
    await press("Escape");
    expect(await fieldText()).toBe("");
    await press("Control+R");
    await stage.page.keyboard.type("one");
    await until("the found command", async () => (await stage.page.locator(".composer__choice--marked").count()) === 1);
    await press("Enter");
    expect(await fieldText()).toBe("echo one-привет");
    await press("Escape");
  });

  it(`asks ${shell} for names`, async () => {
    await (await stage.field()).focus();
    await stage.page.keyboard.type(isPowershell ? "Get-ChildIt" : "ls /etc/bash.bashr");
    await press("Tab");
    const full = isPowershell ? "Get-ChildItem" : "ls /etc/bash.bashrc";
    await until("the name", async () => (await fieldText()).trimEnd() === full);
    await press("Escape");
    expect(await fieldText()).toBe("");
  });

  it(`does not wait for ${shell} after Tab in an empty field`, async () => {
    const tab = await shownTab();
    await (await stage.field()).focus();
    const start = Date.now();
    await press("Tab");
    await run(tab, isPowershell ? "'ta' + 'bbed'" : "echo ta''bbed", "tabbed");
    expect(Date.now() - start).toBeLessThan(4000);
    expect(await stage.page.locator(".toast").count()).toBe(0);
  });

  it(`gives its text to the line of ${shell} when it is switched off, and takes it back`, async () => {
    const tab = await shownTab();
    await (await stage.field()).focus();
    await stage.page.keyboard.type(isPowershell ? "'ke' + 'pt'" : "echo ke''pt");
    await stage.call("updateSettings", { commandField: false });
    await until("the text in the terminal", async () => /ke'.*pt'?$/.test((await stage.output(tab)).trimEnd()));
    await stage.call("updateSettings", { commandField: true });
    await stage.field();
    await until("the text in the field", async () => /ke'.*pt'?$/.test(await fieldText()));
    // A click above the output must not take the keys away.
    const area = await stage.page.locator(".terminal-view--current:not([hidden]) .terminal-view__host").boundingBox();
    if (!area) throw new Error("No terminal");
    await stage.page.mouse.click(area.x + 200, area.y + 30);
    await press("Enter");
    await until("the command has run", async () => (await stage.output(tab)).includes("kept"));
    await stage.field();
  });

  it(`keeps what was typed ahead in ${shell}`, async () => {
    await (await stage.field()).focus();
    await stage.type("sleep 2");
    await until("no field", async () => (await shownFields()) === 0);
    await stage.shot(`field-${shell}-runs`);
    await stage.page.keyboard.type("echo later");
    await stage.field();
    expect(await fieldText()).toBe("echo later");
    await press("Control+C");
    await until("an empty field", async () => (await fieldText()) === "");
  });

  it(`goes on with an unfinished command in ${shell}`, async () => {
    const tab = await shownTab();
    await (await stage.field()).focus();
    await stage.type(isPowershell ? "if (1) {" : "if true; then");
    await until("the second prompt", async () => (await promptText()).startsWith(">"));
    await run(tab, isPowershell ? "'in' + 'side' }" : "echo in''side; fi", "inside");
    await until("the first prompt again", async () => !(await promptText()).startsWith(">"));
  });

  it(`keeps the order of what is typed fast after a long command in ${shell}`, async () => {
    const tab = await shownTab();
    await (await stage.field()).focus();
    await stage.type(isPowershell ? "if (1) {" : "if true; then");
    await until("the second prompt", async () => (await promptText()).startsWith(">"));
    await stage.type(isPowershell ? "sleep 1; 'in' + '2'" : "sleep 1; echo in''2");
    await stage.field();
    await stage.type(isPowershell ? "}" : "fi");
    // The shell has not begun yet, and there must be no field for these keys.
    await stage.type(isPowershell ? "'after' + 'wards'" : "echo after''wards");
    await until("both in their order", async () => /\nin2[\s\S]*\nafterwards/.test(await stage.output(tab)));
    await stage.field();
    expect(await fieldText()).toBe("");
  });

  it(`stays when the prompt of ${shell} has marks of its own`, async () => {
    const tab = await shownTab();
    await (await stage.field()).focus();
    await stage.type(ownPrompt(isPowershell));
    // In bash it has two lines, and only the last one is drawn again and again.
    const lines = stage.page.locator(".terminal-view--current:not([hidden]) .command-field__runs");
    const isShown = async () => isPowershell || (await lines.first().innerText()).trim() === "top";
    await until("the prompt of the user", async () => (await promptText()).trim() === "mine>" && (await isShown()));
    await run(tab, isPowershell ? "'mi' + 'ned'" : "echo mi''ned", "mined");
    expect((await promptText()).trim()).toBe("mine>");
    expect(await isShown()).toBe(true);
    // Bash draws this prompt again before it gives back what was typed ahead.
    for (const text of ["echo later1", "echo later2"]) {
      await stage.type("sleep 1");
      await until("no field", async () => (await shownFields()) === 0);
      await stage.page.keyboard.type(text);
      await stage.field();
      await until("the text typed ahead", async () => (await fieldText()) === text);
      await press("Escape");
    }
    // Right after Enter, before the shell has started the command.
    for (const word of ["one", "two", "three", "four"]) {
      const text = isPowershell ? `'${word}' + 'x'` : `echo ${word}''x`;
      await stage.type(isPowershell ? "'o' + 'k'" : "echo o''k");
      await stage.type(text);
      await until(`${word} has run`, async () => (await stage.output(tab)).includes(`\n${word}x`));
      await stage.field();
    }
  });
}

it("keeps the field when a hook of the user marks commands, and knows the time without the help of bash", async () => {
  const tab = await stage.openShell(stage.project, by("gitbash", "linux"));
  await stage.showTab(tab);
  await run(tab, `trap 'printf "\\e]133;C\\a"' DEBUG; shopt -u promptvars; echo rea''dy`, "ready");
  await stage.page.keyboard.type("ls /etc/bash.bashr");
  await press("Tab");
  await until("the name", async () => (await fieldText()).trimEnd() === "ls /etc/bash.bashrc");
  await press("Escape");
  await run(tab, "sleep 1; echo slo''w", "slow");
  const facts = stage.page.locator(".terminal-view--current:not([hidden]) .command-block__facts");
  await until("the time", async () => /^(1[.,]\d|9\d\d )/.test((await facts.last().innerText()).trim()));
});

it("completes a line with signs that shells count in different ways", async () => {
  await stage.showTab(await stage.openShell(stage.linuxProject, stage.linuxProject.env));
  await (await stage.field()).focus();
  await stage.page.keyboard.type("echo 😀 /etc/bash.bashr; echo 😀");
  for (let step = 0; step < "; echo 😀".length - 1; step++) await press("ArrowLeft");
  await press("Tab");
  await until("the name", async () => (await fieldText()).includes("bashrc"));
  expect(await fieldText()).toMatch(/^echo 😀 \/etc\/bash\.bashrc ?; echo 😀$/u);
  await press("Escape");
});

for (const shell of by(["powershell", "gitbash"], ["linux"])) {
  it(`shows how a command of ${shell} has ended and copies its output`, async () => {
    // The clipboard of the user stays as it is.
    await stage.app.evaluate(({ clipboard }) => {
      Object.assign(globalThis, { copied: undefined });
      clipboard.writeText = async (text) => {
        Object.assign(globalThis, { copied: text });
      };
    });
    const copied = () => stage.app.evaluate(() => (globalThis as { copied?: string }).copied);
    const tab = await stage.openShell(stage.project, shell);
    await stage.showTab(tab);
    const facts = stage.page.locator(".terminal-view--current:not([hidden]) .command-block__facts");
    const isPowershell = shell === "powershell";
    await run(tab, isPowershell ? "cmd /c 'echo o^ne& exit 3'" : "sh -c 'echo o''ne; exit 3'", "\none");
    await until("the code", async () => /^code 3 · \d/.test((await facts.last().innerText()).trim()));
    // The app itself must not change what the command before has left.
    await run(tab, isPowershell ? '"ok: $?"' : 'echo "code: $?"', isPowershell ? "ok: False" : "code: 3");
    await until("two blocks", async () => (await facts.count()) === 2);
    expect(await facts.last().innerText()).not.toContain("code");
    await facts.first().getByRole("button").click();
    expect(await until("the output", copied)).toBe("one");
    await stage.page.locator(".notice--shown").waitFor();
    expect(await stage.page.locator(".toast").count()).toBe(0);
    await stage.shot(`blocks-${shell}`);
  });
}

it("shows no problems, also when the time for the last answers is over", async () => {
  await stage.call("updateSettings", { commandField: false });
  await stage.call("updateSettings", { commandField: true });
  await stage.page.waitForTimeout(10_500);
  expect(await stage.page.locator(".toast").allInnerTexts()).toEqual([]);
  expect(stage.problems).toEqual([]);
});
