import assert from "node:assert/strict";
import { it } from "vitest";
import { by, CMD, startStage, until } from "./harness";

const stage = await startStage("window-crash");

/** The old page is lost for the test driver, so the questions go through the main process. */
const inPage = (script: string) =>
  Promise.race([
    stage.app
      .evaluate(
        ({ BrowserWindow }, code) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(code),
        script,
      )
      .catch((error: Error) => error.message),
    // A call into a page that is not there yet may never be answered.
    new Promise<string>((done) => setTimeout(done, 1000, "no answer")),
  ]);

it("opens a crashed window again while the shells go on", async () => {
  const cmd = await stage.openShell(stage.project, CMD);
  await stage.type(by("set KEPT=value", "KEPT=value"));
  await until("the variable", async () => /KEPT=value\s[\s\S]*[>$]\s*$/.test(await stage.output(cmd)));
  const chat = await stage.call("openChat", stage.project.id, {});
  await stage.call("chatSend", chat.id, { text: "said before", images: [] });
  await until("the answer", async () => (await stage.page.getByRole("log").innerText()).includes("got: said before"));
  // `forcefullyCrashRenderer` sometimes waits until the test driver has gone.
  await stage.app.evaluate(({ BrowserWindow }) =>
    process.kill(BrowserWindow.getAllWindows()[0].webContents.getOSProcessId(), "SIGKILL"),
  );
  const message = "document.querySelector('.toast')?.innerText ?? 'no toast'";
  await until("the message", async () => String(await inPage(message)).includes("Terminals and agents kept"));
  const line = JSON.stringify([cmd.id, by("echo %KEPT%-after\r", 'echo "$KEPT-after"\r')]);
  await inPage(`window.kept = ''; window.ade.on('termData', ({ data }) => { window.kept += data; });
    window.ade.invoke('termWrite', ...${line})`);
  await until("the same shell", async () => String(await inPage("window.kept")).includes("value-after"));
  const words = "document.querySelector('.chat__items')?.innerText ?? 'no chat'";
  await until("the same chat", async () => String(await inPage(words)).includes("got: said before"));
});

it.each(["did-start-loading", "render-process-gone"])(
  "ends also if the page crashes at that moment: %s",
  async (event) => {
    const { app } = stage;
    const ended = new Promise((done) => app.once("close", () => done("ended")));
    await app.evaluate(({ app: main, BrowserWindow }, name) => {
      const { webContents } = BrowserWindow.getAllWindows()[0];
      webContents.once(name as "did-start-loading", () => main.quit());
      process.kill(webContents.getOSProcessId(), "SIGKILL");
    }, event);
    const late = new Promise((done) => setTimeout(done, 12_000, "still runs"));
    assert.equal(await Promise.race([ended, late]), "ended");
    await stage.start();
  },
);
