import { beforeEach, expect, it, vi } from "vitest";
import type { TextProgress } from "../../src/shared/api";
import { DEFAULT_SETTINGS } from "../../src/shared/defaults";
import type { AppState } from "../../src/shared/types";

/** The core: every reading waits until the test answers it. */
const core = vi.hoisted(() => ({
  asked: [] as unknown[][],
  answers: [] as ((value: unknown) => void)[],
  /** The turn takes long. */
  slow: undefined as (() => void) | undefined,
}));
vi.stubGlobal("window", {
  setTimeout: (work: () => void) => {
    core.slow = work;
    return 1;
  },
  ...{ clearTimeout: () => undefined, matchMedia: () => ({ matches: true }) },
  ade: {
    on: () => undefined,
    invoke: (method: string, ...args: unknown[]) => {
      if (method !== "readTexts") return Promise.resolve();
      core.asked.push(args);
      return new Promise((resolve) => {
        core.answers.push(resolve);
      });
    },
  },
});
const { piecesOf, TextReader } = await import("../../src/renderer/texts");
const { useView } = await import("../../src/renderer/state");
type State = import("../../src/renderer/texts").TextState;

let state: State | undefined;
let reader: InstanceType<typeof TextReader>;
const WIN = { env: "win", provider: "claude" } as const;
const LINUX = { env: "wsl:Ubuntu", provider: "codex" } as const;
async function answer(value: TextProgress | Promise<never>): Promise<void> {
  core.answers.shift()?.(value);
  await new Promise((done) => setTimeout(done));
}

beforeEach(() => {
  core.asked.length = 0;
  core.answers.length = 0;
  state = undefined;
  reader = new TextReader(undefined, (now) => {
    state = now;
  });
});

it("reads one part after the other until nothing is left", async () => {
  reader.add(WIN);
  reader.add(LINUX);
  expect(core.asked).toEqual([[{ env: "win" }, "claude", true]]);
  await answer({ left: 60, total: 100 });
  expect(state).toEqual({ left: 60, total: 100, state: "reading", isPartial: false, turn: 1 });
  expect(core.asked.at(-1)).toEqual([{ env: "win" }, "claude", false]);
  await answer({ left: 0, total: 100 });
  expect(core.asked.at(-1)).toEqual([{ env: "wsl:Ubuntu" }, "codex", true]);
  await answer({ left: 10, total: 50 });
  expect(state).toEqual({ left: 10, total: 150, state: "reading", isPartial: false, turn: 3 });
  await answer({ left: 0, total: 50 });
  expect(state).toEqual({ left: 0, total: 150, state: "done", isPartial: false, turn: 4 });
  expect(core.asked).toHaveLength(4);
  // The list was read anew.
  reader.add(WIN);
  expect(core.asked).toHaveLength(5);
  // As much as before, but there may be other words.
  await answer({ left: 0, total: 100 });
  expect(state).toEqual({ left: 0, total: 150, state: "done", isPartial: false, turn: 5 });
});

it("stands still during a pause and goes on from there, and ends with the window", async () => {
  reader.add(WIN);
  reader.pause();
  await answer({ left: 60, total: 100 });
  expect(state).toEqual({ left: 60, total: 100, state: "paused", isPartial: false, turn: 1 });
  expect(core.asked).toHaveLength(1);
  reader.goOn();
  expect(core.asked).toHaveLength(2);
  // Continued before the core has answered: only one question is on its way.
  reader.pause();
  reader.goOn();
  expect(core.asked).toHaveLength(2);
  reader.close();
  const before = state;
  await answer({ left: 30, total: 100 });
  expect(state).toBe(before);
  expect(core.asked).toHaveLength(2);
});

it("leaves out a system the user turns away from, and one with a failure", async () => {
  reader.add(WIN);
  await answer({ left: 60, total: 100 });
  reader.add(LINUX);
  reader.drop("win");
  expect(state).toMatchObject({ left: 0, total: 0 });
  await answer({ left: 30, total: 100 });
  expect(state).toMatchObject({ left: 0, total: 0 });
  expect(core.asked.at(-1)).toEqual([{ env: "wsl:Ubuntu" }, "codex", true]);
  await answer(Promise.reject(new Error("database is locked")));
  expect(core.asked).toHaveLength(3);
  expect(state).toMatchObject({ left: 0, state: "done", isPartial: true });
});

it("tells of texts that wait during a pause, and of a turn that takes long", async () => {
  reader.pause();
  reader.add(WIN);
  expect([state?.state, core.asked.length]).toEqual(["paused", 0]);
  reader.goOn();
  expect([state?.state, core.asked.length]).toEqual(["done", 1]);
  core.slow?.();
  expect(state?.state).toBe("reading");
  await answer({ left: 0, total: 100 });
  expect(state?.state).toBe("done");
});

it("asks for nothing and tells of nothing if the user wants no search in messages", () => {
  useView.setState({ app: { settings: { ...DEFAULT_SETTINGS, searchTexts: false } } as AppState });
  reader.pause();
  reader.add(WIN);
  reader.goOn();
  useView.setState({ app: null });
  expect([state?.state, core.asked.length]).toEqual(["done", 0]);
});

it("tells that something is missing if a file cannot be read or the system ends", async () => {
  reader.add(WIN);
  await answer({ left: 0, total: 100, missing: 1 });
  expect(state).toMatchObject({ state: "done", isPartial: true });
  reader.add(WIN);
  await answer({ left: 0, total: 100 });
  expect(state).toMatchObject({ isPartial: false });
  reader.add(LINUX);
  await answer({ left: 30, total: 50 });
  await answer({ left: 0, total: 0, isStopped: true });
  expect(state).toEqual({ left: 30, total: 150, state: "done", isPartial: true, turn: 4 });
  expect(core.asked).toHaveLength(4);
});

it("does not wait for a server, and tells the end only when all are read", async () => {
  reader.add({ env: "ssh:a", provider: "claude" });
  reader.add(WIN);
  reader.add(LINUX);
  expect(core.asked.map(([where]) => where)).toEqual([{ env: "ssh:a" }, { env: "win" }]);
  const [server] = core.answers.splice(0, 1);
  await answer({ left: 0, total: 100 });
  await answer({ left: 0, total: 50 });
  expect(core.asked).toHaveLength(3);
  core.slow?.();
  server({ left: 0, total: 10 });
  await vi.waitFor(() => expect(state).toMatchObject({ total: 160, state: "done", turn: 3 }));
});

it("asks for the texts of a project only", () => {
  new TextReader({ id: "p" }, () => undefined).add(WIN);
  expect(core.asked).toEqual([[{ projectId: "p" }, "claude", true]]);
});

it("finds the words in a quote, whatever signs they have", () => {
  const found = (text: string, query: string) =>
    piecesOf(text, query).map(({ text: piece, isFound }) => (isFound ? `[${piece}]` : piece));
  expect(found("The Ошибка in f(x)", "ошиб f(x)")).toEqual(["The ", "[Ошиб]", "ка in ", "[f(x)]"]);
  expect(found("word", "")).toEqual(["word"]);
  expect(piecesOf("a word", "word").map(({ from }) => from)).toEqual([0, 2]);
});
