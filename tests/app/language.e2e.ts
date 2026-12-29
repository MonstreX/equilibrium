import { join } from "node:path";
import { expect, it } from "vitest";
import { t } from "../../src/shared/texts";
import { by, SHELL, startStage, until } from "./harness";

const stage = await startStage("language");
const shell = await stage.openShell(stage.project, SHELL);
const chat = await stage.call("openChat", stage.project.id, {});
const file = await stage.call("openFile", stage.project.id, "favicon.png");

const button = (name: string) => stage.page.getByRole("button", { name, exact: true });
const field = (name: string) => stage.page.getByRole("textbox", { name, exact: true });
const titleOf = async (id: string) => (await stage.call("getState")).tabs.find((tab) => tab.id === id)?.title;
const locale = () => stage.app.evaluate(({ app }) => app.getLocale());
const htmlLanguage = () => stage.page.evaluate(() => document.documentElement.lang);
/** Every word the window shows, also in hints and for screen readers. */
const words = () =>
  stage.page.evaluate(() =>
    [document.body, ...document.body.querySelectorAll("*")]
      .flatMap((element) => ["aria-label", "title", "placeholder"].map((name) => element.getAttribute(name) ?? ""))
      .concat(document.body.textContent ?? "")
      .join("\n"),
  );

async function choose(menu: string, label: string, language: string): Promise<void> {
  await button(menu).click();
  await stage.page.getByRole("combobox", { name: label }).selectOption(language);
  await stage.page.keyboard.press("Escape");
}

it("is English at the first start", async () => {
  expect(await htmlLanguage()).toBe("en");
  expect(await titleOf(chat.id)).toBe("Claude chat");
  for (const tab of [shell, chat, file]) {
    await stage.call("setActiveTab", tab.projectId, tab.id);
    await stage.page.waitForTimeout(300);
    // Only the folder of the test has a Russian name.
    expect((await words()).replaceAll("мой проект", "")).not.toMatch(/[а-яё]/i);
  }
});

it("has words of its own where the browser would use those of Windows", async () => {
  expect(await locale()).toMatch(/^en/);
  await button(t().project.actions("мой проект")).click();
  await button("Name and icon…").click();
  await button("Choose a file…").waitFor();
  expect(await stage.page.locator("input[type=file]:visible").count()).toBe(0);
  await stage.page.getByLabel("Picture file").setInputFiles(join(stage.folder, "favicon.png"));
  await button("Remove picture").waitFor();
  await field("Name").fill(" ");
  expect(await button("Save").isDisabled()).toBe(true);
  await field("Name").press("Enter");
  await stage.shot("project-dialog");
  await button("Cancel").click();
});

it("changes at once, and nothing that is open or runs begins anew", async () => {
  await stage.showTab(shell);
  await (await stage.field()).press("Escape");
  await stage.type(by("echo kept-$PID", "echo kept-$$"));
  await until("the answer", async () => /kept-\d+/.test(await stage.output(shell)));
  await until("the block", async () => (await stage.page.getByRole("button", { name: "Copy output" }).count()) > 0);
  const { pid } = (await stage.output(shell)).match(/kept-(?<pid>\d+)/)?.groups ?? {};
  await stage.call("setActiveTab", chat.projectId, chat.id);
  await field("Message").fill("not sent yet");

  await choose("Settings", "Language", "Русский");
  await button("Новый таб").waitFor();
  expect(await htmlLanguage()).toBe("ru");
  expect(await field("Сообщение").inputValue()).toBe("not sent yet");
  await until("the name of the chat", async () => (await titleOf(chat.id)) === "Чат Claude");
  await stage.shot("language-ru");
  await expect(stage.call("renameTab", "none", "x")).rejects.toThrow("Таб не найден.");

  await stage.showTab(shell);
  await stage.page.getByRole("button", { name: "Копировать вывод" }).first().waitFor();
  await stage.type(by("echo again-$PID", "echo again-$$"));
  await until("the same shell", async () => (await stage.output(shell)).includes(`again-${pid}`));
});

it("stays chosen after a restart", async () => {
  // The state is written a moment after its change.
  await stage.page.waitForTimeout(800);
  await stage.app.close();
  await stage.start();
  await button("Настройки").waitFor();
  expect(await locale()).toBe("ru");
  expect(await titleOf(chat.id)).toBe("Чат Claude");
  await expect(stage.call("renameTab", "none", "x")).rejects.toThrow("Таб не найден.");
  await choose("Настройки", "Язык", "English");
  await button("Settings").waitFor();
  await until("the name of the chat", async () => (await titleOf(chat.id)) === "Claude chat");
  expect((await words()).replaceAll("мой проект", "")).not.toMatch(/[а-яё]/i);
});

it("reports no errors in the page", () => {
  expect(stage.problems).toEqual([]);
});
