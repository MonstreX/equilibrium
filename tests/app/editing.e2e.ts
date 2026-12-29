import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { inLinux, startStage, until } from "./harness";

const stage = await startStage("editing");
const { project, folder, linuxProject, linuxFolder } = stage;
const file = join(folder, "main.ts");
const first = Array.from({ length: 60 }, (_, line) => `const line${line + 1} = ${line + 1};\r\n`).join("");
writeFileSync(file, first);
await stage.call("openFile", project.id, "main.ts");

const button = (name: string) => stage.page.getByRole("button", { name, exact: true });
const field = () => stage.page.getByRole("textbox", { name: "Text of the file main.ts" });
const mark = () => stage.page.getByRole("img", { name: "Not saved" });
const press = (keys: string) => stage.page.keyboard.press(keys);
const type = (text: string) => stage.page.keyboard.type(text);
const written = (text: string) => until(`"${text}" in the file`, async () => readFileSync(file, "utf8").includes(text));

it("changes a file and keeps its line ends", async () => {
  await button("Edit").click();
  await field().waitFor();
  expect(await button("Save").isDisabled()).toBe(true);
  await press("Control+End");
  await type("if (line1) {");
  await press("Enter");
  await press("Tab");
  await type("run();");
  await press("Enter");
  await type("}");
  await mark().waitFor();
  await stage.page.locator('.editor__look span[style*="color"]').first().waitFor();
  await stage.shot("editor");
  await press("Control+S");
  await written("if (line1) {\r\n  run();\r\n  }");
  expect(readFileSync(file, "utf8").startsWith(first)).toBe(true);
  await until("no mark", async () => (await mark().count()) === 0);
  // The text and the caret are where they were.
  await type("!");
  expect((await field().inputValue()).endsWith("\n  }!")).toBe(true);
  await press("Control+Z");
  await until("no change", async () => button("Save").isDisabled());
});

it("tells where the caret is", async () => {
  const bar = stage.page.getByRole("region", { name: "Status bar" });
  const says = (words: string) => until(words, async () => (await bar.innerText()).includes(words));
  await says("CRLF");
  await press("Control+Home");
  await says("Ln 1, Col 1");
  await press("ArrowDown");
  await press("Shift+End");
  await says("Ln 2, Col 17 (16 selected)");
  await press("ArrowRight");
  await says("Ln 2, Col 17\n");
});

it("lies exactly over its coloured lines", async () => {
  await press("Control+Home");
  const { look, text } = await stage.page.evaluate(() => {
    const box = (name: string) => document.querySelector(name)?.getBoundingClientRect().toJSON();
    return { look: box(".editor__look"), text: box(".editor__text") };
  });
  expect(text).toEqual(look);
  const sizes = await field().evaluate((element) => [element.scrollHeight - element.clientHeight, element.scrollTop]);
  expect(sizes).toEqual([0, 0]);
});

it("keeps what is not saved over another tab, a new page and a failure", async () => {
  await field().focus();
  await press("Control+Home");
  await type("// kept\n");
  const tab = (await stage.call("getState")).tabs.find(({ kind }) => kind === "file");
  await stage.call("openDiff", project.id, null);
  await field().waitFor({ state: "detached" });
  await mark().waitFor();
  await stage.call("setActiveTab", project.id, tab?.id ?? "");
  await field().waitFor();
  expect((await field().inputValue()).startsWith("// kept\n")).toBe(true);
  await stage.page.reload();
  await field().waitFor();
  expect((await field().inputValue()).startsWith("// kept\n")).toBe(true);
  await until("the kept text", async () => {
    const { tabs } = await stage.call("getState");
    return tabs.some((one) => one.kind === "file" && one.unsaved);
  });
  // The state itself is on the disk a moment later.
  await stage.page.waitForTimeout(600);
  await stage.kill();
  await stage.start();
  await field().waitFor();
  expect((await field().inputValue()).startsWith("// kept\n")).toBe(true);
  expect(readFileSync(file, "utf8").startsWith("const")).toBe(true);
  await mark().waitFor();
});

it("asks before it writes over the change of another program", async () => {
  writeFileSync(file, "other\r\n");
  await stage.page.getByText("has changed on disk since").waitFor();
  await button("Save").click();
  await stage.page.getByRole("heading", { name: "The file has changed on disk" }).waitFor();
  await stage.shot("editor-conflict");
  await button("Cancel").click();
  expect(readFileSync(file, "utf8")).toBe("other\r\n");
  await mark().waitFor();
  await button("Save").click();
  await button("Write my text").click();
  await written("// kept\r\nconst line1 = 1;\r\n");
  await until("no mark", async () => (await mark().count()) === 0);
});

it("follows the file while nothing is changed, and forgets changes only when asked to", async () => {
  writeFileSync(file, "from outside\n");
  await until("the new text", async () => (await field().inputValue()) === "from outside\n");
  await field().focus();
  await type("mine ");
  await button("Close main.ts").click();
  await stage.page.getByText("The edits in the file are not saved and will be lost.").waitFor();
  await button("Cancel").click();
  expect(await field().inputValue()).toContain("mine ");
  await button("Discard edits").click();
  await stage.page.getByRole("dialog").getByRole("button", { name: "Discard edits" }).click();
  await button("Edit").waitFor();
  expect(readFileSync(file, "utf8")).toBe("from outside\n");
  expect(await mark().count()).toBe(0);
});

it("keeps the changes of a file that has gone", async () => {
  await button("Edit").click();
  await type("saved again ");
  await mark().waitFor();
  rmSync(file);
  await stage.page.getByText("The file cannot be read, but your edits are kept").waitFor();
  await press("Control+S");
  await button("Write my text").click();
  await written("saved again");
  await until("the file again", async () => (await stage.page.getByText("file cannot be read").count()) === 0);
  await button("Finish editing").click();
  await button("Close main.ts").click();
  await until("no tab", async () => (await button("Close main.ts").count()) === 0);
});

it("changes a file in WSL, also behind a link, and keeps its rights", async () => {
  inLinux(`cd ${linuxFolder} && printf 'echo one\\n' > run.sh && chmod 751 run.sh && ln -s run.sh way.sh`);
  await stage.call("setActiveProject", linuxProject.id);
  await stage.call("openFile", linuxProject.id, "way.sh");
  await button("Edit").click();
  await press("Control+End");
  await type("echo two");
  await press("Control+S");
  await until("the text", async () => inLinux(`cat ${linuxFolder}/run.sh`) === "echo one\necho two");
  expect(inLinux(`stat -c %a ${linuxFolder}/run.sh; readlink ${linuxFolder}/way.sh`)).toBe("751\nrun.sh");
  expect(stage.problems).toEqual([]);
});
