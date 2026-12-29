import { afterAll, expect, it } from "vitest";
import { ReleaseServer } from "../update/server";
import { SHELL, startStage, until } from "./harness";

const server = new ReleaseServer();
await server.start();
afterAll(() => server.stop());
// The app of the tests comes from the sources, so it only leads to the page of a release.
process.env.ADE_UPDATE_SOURCE = server.source;
const stage = await startStage("update");

const about = () => stage.page.getByRole("dialog", { name: "About Equilibrium" });
const inAbout = (name: string) => about().getByRole("button", { name, exact: true });
const button = () => stage.page.getByRole("button", { name: /^About Equilibrium/ });
const close = async () => {
  await stage.page.keyboard.press("Escape");
  await about().waitFor({ state: "detached" });
};
const opened = () => stage.app.evaluate(() => (globalThis as unknown as { links: string[] }).links);

it("finds a newer version by itself soon after the start, and says it with a dot", async () => {
  await stage.page.getByRole("button", { name: "About Equilibrium. Version 0.2.0 is available" }).waitFor();
  await stage.shot("about-button");
  await button().click();
  await about().getByText("Version 0.2.0 is available").waitFor();
  await about().getByText("January 15, 2027").waitFor();
  // What is new is data: a tag in it is only text.
  const news = about().getByRole("region", { name: "What is new in 0.2.0" });
  await news.getByText("One <b>new</b> thing").waitFor();
  expect(await news.getByRole("heading").allInnerTexts()).toEqual(["What is new in 0.2.0", "New", "Fixed"]);
  // That of the version that runs is below.
  await about().getByRole("region", { name: "What is new in 0.1.0" }).getByRole("listitem").first().waitFor();
  await stage.shot("about-news");
});

it("shows the logo, the version and the way to report a defect", async () => {
  await about()
    .getByText(/^Version \d+\.\d+\.\d+$/)
    .waitFor();
  await until("the logo", () =>
    about()
      .locator("img")
      .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0),
  );
  await about().getByText("© 2026 MonstreX").waitFor();
  // Instead of the browser and the file manager of the user; what the system answers is a failure.
  await stage.app.evaluate(({ shell }) => {
    const links: string[] = [];
    Object.assign(globalThis, { links });
    shell.openExternal = async (link) => void links.push(link);
    shell.openPath = async (path) => `Asked for ${path}`;
  });
  await inAbout("Open the page of the release").click();
  await inAbout("MIT licence").click();
  await inAbout("Project on GitHub").click();
  await inAbout("Report a defect").click();
  const home = "https://github.com/MonstreX/equilibrium";
  await until("four pages", async () => (await opened()).length === 4);
  expect(await opened()).toEqual([`${server.url}/page`, `${home}/blob/main/LICENSE`, home, `${home}/issues/new`]);
  await inAbout("Open the folder with the logs").click();
  await stage.page.getByText(`Asked for ${stage.dataDir}`).first().waitFor();
  await stage.page.getByRole("button", { name: "Close message" }).first().click();
});

it("takes the offer away when it is postponed, also after a restart, and still shows it", async () => {
  await inAbout("Postpone").click();
  await about().waitFor({ state: "detached" });
  await stage.page.getByRole("button", { name: "About Equilibrium", exact: true }).waitFor();
  const asked = server.asked.length;
  await stage.app.close();
  await stage.start();
  await stage.page.getByRole("button", { name: "About Equilibrium", exact: true }).click();
  await about().getByText("Version 0.2.0 is available").waitFor();
  // The week is not over.
  expect(server.asked.length).toBe(asked);
  await close();
});

it("asks when the user wants it, and tells what has gone wrong", async () => {
  const check = () => inAbout("Check for updates").click();
  server.answers.set("/latest", (response) => response.writeHead(403).end("{}"));
  await button().click();
  await check();
  await about()
    .getByText(/refused the request \(403\)/)
    .waitFor();
  server.answers.clear();
  server.version = "0.0.9";
  await check();
  await about().getByText("This is the newest version.").waitFor();
  await inAbout("Check for updates").waitFor();
  await about().getByRole("region", { name: "What is new in 0.1.0" }).waitFor();
  await stage.shot("about-newest");
  await close();
});

it("speaks the language of the interface, also in what is new", async () => {
  server.version = "0.2.0";
  await stage.call("updateSettings", { language: "ru", theme: "paper" });
  await stage.page.getByRole("button", { name: /^О программе/ }).click();
  await stage.page.getByRole("button", { name: "Проверить обновления" }).click();
  await stage.page.getByText("Одна новая вещь").waitFor();
  await stage.page.getByText("15 января 2027").waitFor();
  await stage.shot("about-news-ru");
  await stage.page.keyboard.press("Escape");
  await stage.call("updateSettings", { language: "en", theme: "graphite" });
});

/** What the window shows while an update goes on; the real one needs an installed app. */
async function show(change: object): Promise<void> {
  const update = { ...(await stage.call("updateState")), ...change };
  await stage.app.evaluate(({ BrowserWindow }, state) => {
    BrowserWindow.getAllWindows()[0].webContents.send("ade:event", "update", state);
  }, update);
}

it("shows the download, and asks before the restart if a command works", async () => {
  const file = { for: "x", name: "x.zip", url: "x", size: 173_638_086, unpacked: 400_000_000, sha256: "x" };
  const { release } = await stage.call("updateState");
  await button().click();
  await show({ release: { ...release, file } });
  await about().getByText("January 15, 2027 · 166 MB").waitFor();
  await inAbout("Update").waitFor();
  await show({ step: "loading", loaded: 0.42 });
  await about().getByText("Downloading: 42%").waitFor();
  expect(await about().getByRole("progressbar").getAttribute("value")).toBe("42");
  await stage.shot("about-loading");
  await inAbout("Cancel").waitFor();
  await show({ step: "placing" });
  await about().getByText("Preparing the new version…").waitFor();
  const shell = await stage.openShell(stage.project, SHELL);
  await show({ step: "ready" });
  await about().getByText("Version 0.2.0 is ready").waitFor();
  await stage.shot("about-ready");
  await inAbout("Later").click();
  await stage.showTab(shell);
  await stage.type(process.platform === "win32" ? "ping -n 60 127.0.0.1" : "sleep 60");
  await until("the command works", async () => (await stage.tabState(shell)) === "working");
  await stage.page.getByRole("button", { name: "About Equilibrium. Version 0.2.0 is ready" }).click();
  await inAbout("Restart now").click();
  const question = stage.page.getByRole("dialog", { name: "Restart the app?" });
  await question.getByText("are still working").waitFor();
  await question.getByRole("button", { name: "Restart now" }).click();
  // The app itself knows that nothing is ready here, so it goes on.
  await stage.page.getByText("The new version is not ready yet.").first().waitFor();
  expect(await stage.tabState(shell)).toBe("working");
});

it("has caused no errors in the page", async () => {
  expect(stage.problems).toEqual([]);
});
