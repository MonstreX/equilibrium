import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { by, isLinux, startStage, until } from "./harness";

declare global {
  interface Window {
    /** The length of every sound that was played, in samples. */
    heard: number[];
    looks: boolean;
  }
}

const stage = await startStage("alerts", (home) => {
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(home, ".claude", ".credentials.json"), "{}");
});
const { page, project, linuxProject } = stage;

/** What Windows has been told, instead of the taskbar of the person at the computer. */
interface Taskbar {
  badges: { words: string; picture?: string }[];
  flashes: boolean[];
}
await stage.app.evaluate(({ BrowserWindow }) => {
  const taskbar: Taskbar = { badges: [], flashes: [] };
  Object.assign(globalThis, { taskbar });
  const [window] = BrowserWindow.getAllWindows();
  window.isFocused = () => false;
  window.setOverlayIcon = (picture, words) => {
    taskbar.badges.push({ words, picture: picture?.toDataURL() });
  };
  window.flashFrame = (on) => {
    taskbar.flashes.push(on);
  };
});
const taskbar = () => stage.app.evaluate(() => (globalThis as unknown as { taskbar: Taskbar }).taskbar);
const badge = async (words: string) => {
  // Linux has no such sign, and nobody may ask for it there.
  if (isLinux) {
    expect((await taskbar()).badges).toEqual([]);
    return undefined;
  }
  await until(`the sign "${words}"`, async () => (await taskbar()).badges.at(-1)?.words === words);
  return (await taskbar()).badges.at(-1);
};
/** For the eyes of a person, as the pictures of the window. */
async function keep(shown: { picture?: string } | undefined, name: string): Promise<void> {
  if (isLinux) return;
  const png = Buffer.from(shown?.picture?.split(",")[1] ?? "", "base64");
  // The width and the height in the head of a PNG.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([32, 32]);
  writeFileSync(join(import.meta.dirname, "../../test-results", `${name}.png`), png);
}

await page.evaluate(() => {
  window.heard = [];
  window.looks = true;
  document.hasFocus = () => window.looks;
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function play(...args) {
    window.heard.push(this.buffer?.length ?? 0);
    start.apply(this, args);
  };
});
const heard = () => page.evaluate(() => window.heard);
/** The user goes to another program or comes back. */
const look = (looks: boolean) =>
  page.evaluate((now) => {
    window.looks = now;
    window.dispatchEvent(new Event(now ? "focus" : "blur"));
  }, looks);

async function say(text: string): Promise<void> {
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill(text);
  await field.press("Enter");
}

it("tells of an answer with a sound, and in Windows with a number in the taskbar, until the user looks at it", async () => {
  const chat = await stage.call("openChat", project.id, {});
  await say("first");
  await page.getByRole("log").getByText("got: first").waitFor();
  await until("the answer", async () => (await stage.tabState(chat)) === "idle");
  await look(false);
  await say("second");
  await keep(await badge("Agents with a new answer: 1"), "taskbar-finished");
  await until("the sound", async () => (await heard()).length > 0);
  expect(await heard()).toHaveLength(1);
  await look(true);
  expect((await badge(""))?.picture).toBeUndefined();
  expect((await taskbar()).flashes).toEqual([]);
});

it("flashes and shows the question of an agent in another project", async () => {
  const before = (await heard()).length;
  const chat = (await stage.call("getState")).tabs.find(({ kind }) => kind === "chat");
  if (!chat) throw new Error("no chat");
  // A question that comes while the user still looks at the chat has no sound.
  await stage.call("setActiveProject", linuxProject.id);
  await stage.call("chatSend", chat.id, { text: "ask", images: [] });
  await keep(await badge("Agents waiting for an answer: 1"), "taskbar-attention");
  await until("the sound", async () => (await heard()).length > before);
  expect((await taskbar()).flashes).toEqual([true]);
  // Windows may have forgotten the sign: it is told again when the user goes elsewhere.
  const told = (await taskbar()).badges.length;
  await stage.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit("blur");
  });
  expect((await taskbar()).badges.slice(told).map(({ words }) => words)).toEqual(
    by(["Agents waiting for an answer: 1"], []),
  );
  // The question stays although the user has come back; the flashing does not.
  await stage.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit("focus");
  });
  expect((await taskbar()).flashes).toEqual([true, false]);
  await stage.call("updateSettings", { taskbarBadge: false });
  await badge("");
});

it("lets the user hear and choose the sounds", async () => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Notifications", exact: true }).click();
  const before = (await heard()).length;
  const choice = dialog.getByRole("combobox", { name: "Sound when an agent asks" });
  const listen = dialog.getByRole("button", { name: "Play: Sound when an agent asks" });
  await choice.selectOption({ label: "Glass" });
  await listen.click();
  const sounds = (await heard()).slice(before);
  expect(sounds).toHaveLength(2);
  expect(sounds[0]).toBe(sounds[1]);
  await stage.shot("settings-notifications");
  // Those of the set are files: the page must be allowed to play them.
  const played = page.evaluate(
    () =>
      new Promise((done) => {
        const { play } = HTMLAudioElement.prototype;
        HTMLAudioElement.prototype.play = function start() {
          this.addEventListener("ended", () => done(this.duration > 1));
          this.addEventListener("error", () => done(this.error?.message));
          return play.call(this);
        };
      }),
  );
  await choice.selectOption({ label: "Koto" });
  expect(await played).toBe(true);
  await choice.selectOption({ label: by("Windows", "System") });
  expect(await listen.isDisabled()).toBe(true);
  expect(await heard()).toHaveLength(before + 2);
  const { settings } = await stage.call("getState");
  expect(settings).toMatchObject({ soundAsk: "windows", soundDone: "marimba", soundVolume: 60 });
  expect(stage.problems).toEqual([]);
});
