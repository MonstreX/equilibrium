import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { speakAsBefore } from "../src/main/language";
import { Store } from "../src/main/store";
import { describeRun } from "../src/renderer/chat/groups";
import type { ToolItem } from "../src/renderer/chat/tools";
import { resetTime } from "../src/renderer/limits";
import { duration } from "../src/renderer/terminal/text";
import { currentLanguage, LANGUAGES, perLanguage, setLanguage, t } from "../src/shared/texts";
import { en } from "../src/shared/texts/en";
import { isChatName, translateNames } from "../src/shared/texts/names";
import { ru } from "../src/shared/texts/ru";
import type { AppState } from "../src/shared/types";

const SOURCES = resolve(import.meta.dirname, "../src");
const SCRIPTS = resolve(SOURCES, "../resources/shell");
const CYRILLIC = /[а-яё]/i;

afterEach(() => setLanguage("en"));

/** Every text by its path. Values are numbers, which no text has by itself. */
function textsOf(node: unknown, path = ""): [string, string][] {
  if (typeof node === "string") return [[path, node]];
  if (typeof node === "function") return [[path, String(node(111, 222, 333, 444, 555))]];
  return Object.entries(node as object).flatMap(([key, value]) => textsOf(value, path ? `${path}.${key}` : key));
}

describe("the texts of the interface", () => {
  it("are only in the dictionaries", () => {
    const files = readdirSync(SOURCES, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => /\.(tsx?|html|css)$/.test(name) && !name.startsWith("shared/texts/"));
    expect(files.length).toBeGreaterThan(150);
    expect(files.filter((name) => CYRILLIC.test(readFileSync(join(SOURCES, name), "utf8")))).toEqual([]);
    // What the shells print themselves.
    const scripts = readdirSync(SCRIPTS, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ parentPath, name }) => join(parentPath, name));
    expect(scripts.length).toBeGreaterThan(3);
    expect(scripts.filter((name) => CYRILLIC.test(readFileSync(name, "utf8")))).toEqual([]);
  });

  it("are not left to the browser, which speaks the language of Windows", () => {
    const sources = readdirSync(join(SOURCES, "renderer"), { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".tsx"))
      .map((name) => readFileSync(join(SOURCES, "renderer", name), "utf8"));
    const tags = (name: string) =>
      sources.flatMap((text) => text.match(new RegExp(`<${name}\\s[^]*?\\n? *>\\n`, "g")) ?? []);
    expect(tags("form").length).toBeGreaterThan(3);
    // Otherwise the browser says itself what is wrong with a field.
    expect(tags("form").filter((tag) => !tag.includes("noValidate"))).toEqual([]);
    // Its field for a file has a button and a text of its own.
    const files = tags("input").filter((tag) => tag.includes('type="file"'));
    expect(files.map((tag) => / hidden /.test(tag))).toEqual([true]);
  });

  it("are in English without a word of another language", () => {
    expect(textsOf(en).filter(([, text]) => CYRILLIC.test(text) || !text.trim())).toEqual([]);
  });

  it("name the same values in every language", () => {
    const valuesOf = (texts: unknown) =>
      textsOf(texts).map(([path, text]) => [path, [...new Set(text.match(/([1-5])\1\1/g))].sort()]);
    expect(valuesOf(ru)).toEqual(valuesOf(en));
  });

  it("follow the chosen language, with its numbers, times and forms of words", () => {
    const tool = (id: string, name: string): ToolItem => ({ id, type: "tool", name, input: {}, status: "done" });
    const tools = [tool("1", "Read"), tool("2", "Bash"), tool("3", "Bash")];
    const run = () => describeRun({ id: "r", items: tools, tools, folds: true }).text;
    const [now, later] = [new Date(2026, 5, 1, 12).getTime(), new Date(2026, 5, 4, 17).getTime()];
    const words = () => [t().words.close, run(), duration(1.5), resetTime(later, now)];
    expect(words()).toEqual(["Close", "3 actions: 2 commands, 1 read", "1.5 s", expect.stringContaining("June 4")]);
    setLanguage("ru");
    expect(words()).toEqual([
      ...["Закрыть", "3 действия: 2 команды, 1 чтение", "1,5 с", expect.stringContaining("4 июня")],
    ]);
  });

  it("are offered in languages that are named in themselves", () => {
    expect(LANGUAGES).toEqual([
      { id: "en", name: "English" },
      { id: "ru", name: "Русский" },
    ]);
  });
});

it("makes a format once for each language", () => {
  const make = vi.fn((language: string) => ({ language }));
  const format = perLanguage(make);
  expect(format()).toBe(format());
  setLanguage("ru");
  expect(format()).toEqual({ language: "ru" });
  setLanguage("en");
  expect(format()).toEqual({ language: "en" });
  expect(make).toHaveBeenCalledTimes(2);
});

const named = () =>
  ({
    accounts: [
      { id: "1", provider: "claude", env: "win", name: "Основной", dir: null },
      { id: "2", provider: "claude", env: "win", name: "Основной", dir: "C:\\own" },
      { id: "3", provider: "codex", env: "win", name: "Mine", dir: null },
    ],
    tabs: [
      { id: "a", projectId: "p", kind: "chat", provider: "claude", title: "Чат Claude 2" },
      { id: "b", projectId: "p", kind: "chat", provider: "codex", title: "Чат Claude" },
      { id: "c", projectId: "p", kind: "diff", commit: null, title: "Изменения" },
      { id: "d", projectId: "p", kind: "diff", commit: "0123456789abcdef", title: "Коммит 01234567" },
      { id: "e", projectId: "p", kind: "chat", provider: "claude", title: "Чат Claude сломан" },
      { id: "f", projectId: "p", kind: "file", path: "x", title: "Изменения" },
      { id: "g", projectId: "p", kind: "diff", commit: null, file: "Изменения", title: "Изменения" },
      { id: "h", projectId: "p", kind: "terminal", agent: { provider: "claude" }, title: "Чат Claude" },
      { id: "i", projectId: "p", kind: "terminal", login: true, accountId: "3", title: "Вход: Mine" },
      { id: "j", projectId: "p", kind: "terminal", title: "Чат Claude" },
      { id: "k", projectId: "p", kind: "terminal", login: true, accountId: "1", title: "Вход: Основной 2" },
      // The account got another name after its tab was opened, or is gone.
      { id: "l", projectId: "p", kind: "terminal", login: true, accountId: "3", title: "Вход: old name" },
      { id: "m", projectId: "p", kind: "terminal", login: true, accountId: "none", title: "Вход: Основной" },
      { id: "n", projectId: "p", kind: "chat", provider: "codex", title: "Без названия" },
      // The user has given these.
      { id: "o", projectId: "p", kind: "diff", commit: null, title: "Изменения", renamed: true },
      { id: "q", projectId: "p", kind: "chat", provider: "claude", title: "Чат Claude", renamed: true },
      // And this one is the first message of the chat.
      { id: "r", projectId: "p", kind: "chat", provider: "claude", title: "Чат Claude", titled: true },
    ],
  }) as unknown as AppState;

const titles = ({ accounts, tabs }: AppState) => [
  accounts.map(({ name }) => name).join(),
  tabs.map(({ title }) => title).join(),
];

it("translates the names the app has given, and leaves all others alone", () => {
  const state = named();
  translateNames(state);
  const others = "Чат Claude сломан,Изменения,Изменения";
  const terminals = "Claude chat,Login: Mine,Чат Claude,Login: Main 2";
  const later = "Login: old name,Login: Основной,Untitled,Изменения,Чат Claude,Чат Claude";
  expect(titles(state)).toEqual([
    "Main,Основной,Mine",
    `Claude chat 2,Чат Claude,Changes,Commit 01234567,${others},${terminals},${later}`,
  ]);
  setLanguage("ru");
  translateNames(state);
  expect(titles(state)).toEqual(titles(named()));
  expect([isChatName("Claude chat 2", "Claude"), isChatName("Чат Claude", "Claude")]).toEqual([true, true]);
  expect([isChatName("Claude chat about x", "Claude"), isChatName("Чат Codex", "Claude")]).toEqual([false, false]);
});

it("leaves the name alone that the user has given to the main account", () => {
  const { accounts, ...rest } = named();
  const state: AppState = { ...rest, accounts: [{ ...accounts[0], renamed: true }, ...accounts.slice(1)] };
  translateNames(state);
  expect(state.accounts[0].name).toBe("Основной");
  // The login was opened under another name.
  expect(state.tabs.find(({ id }) => id === "k")?.title).toBe("Login: Main 2");
  const same = state.tabs.find(({ id }) => id === "k");
  if (same) same.title = "Вход: Основной";
  translateNames(state);
  expect(same?.title).toBe("Login: Основной");
});

describe("the language of the core", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ade-test-"));
  });
  const start = (state: object) => {
    writeFileSync(join(dir, "state.json"), JSON.stringify({ ...named(), projects: [], ...state }));
    return new Store(dir, vi.fn());
  };
  afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));

  it("is English after an update from a version that knew no languages", () => {
    setLanguage("ru");
    const store = start({ settings: { theme: "forest" }, open: true });
    expect([store.state.settings.language, currentLanguage()]).toEqual(["en", "en"]);
    expect(store.notice).toContain("The last run ended with a crash");
    expect(store.state.tabs[0].title).toBe("Claude chat 2");
  });

  it("is English if the file names one the app does not have", () => {
    for (const language of ["de", null, 5]) {
      expect(start({ settings: { theme: "forest", language } }).state.settings).toMatchObject({
        ...{ theme: "forest", language: "en" },
      });
      expect(t()).toBe(en);
    }
  });

  it("is known to the process with the window before the core works", () => {
    speakAsBefore(dir);
    expect(currentLanguage()).toBe("en");
    start({ settings: { language: "ru" } });
    speakAsBefore(dir);
    expect(currentLanguage()).toBe("ru");
    setLanguage("en");
    renameSync(join(dir, "state.json"), join(dir, "state.previous.json"));
    writeFileSync(join(dir, "state.json"), "damaged");
    speakAsBefore(dir);
    expect(currentLanguage()).toBe("ru");
  });
});
