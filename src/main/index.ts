import { createHash } from "node:crypto";
import { join } from "node:path";
import { APP_NAME } from "@shared/name";
import { currentLanguage, t } from "@shared/texts";
import { app, dialog, Menu, session } from "electron";
import { App } from "./app";
import { desktop } from "./desktop";
import { registerFrames, serveFrames } from "./frames";
import { ownFetch } from "./own-fetch";
import { resourceOf } from "./resources";
import { devServer } from "./window";

const shortHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12);

const scripts = resourceOf("shell");
// The project that is being worked on must not touch the tabs of the installed app.
const folder = app.isPackaged ? APP_NAME : `${APP_NAME} (dev)`;
const dataDir = process.env.ADE_DATA_DIR ?? join(app.getPath("appData"), folder);
// Also separates the single-instance lock of tests from the user's running app.
app.setPath("userData", dataDir);
desktop.introduce(APP_NAME, app.isPackaged);
registerFrames();

if (app.requestSingleInstanceLock()) {
  const ade = new App(
    { dataDir, scripts, script: join(import.meta.dirname, "core.js") },
    {
      dataDir,
      archive: join(import.meta.dirname, "..", "machine.tar.gz"),
      askScript: resourceOf("ssh", "ask.cjs"),
      // On a server the installed app and any other one keep their states apart, too.
      data: app.isPackaged && !process.env.ADE_DATA_DIR ? "data" : `data-${shortHash(dataDir)}`,
      load: (url, signal) => ownFetch(url, { signal }),
    },
  );
  // For what Chromium itself shows, such as the window with colours. It takes another language only when it starts.
  app.commandLine.appendSwitch("lang", currentLanguage());
  app.on("second-instance", () => ade.focus());
  // Before Electron starts the page: a process that is created at the same moment inherits the end of the page's
  // channel, and as long as this process lives, nobody learns that the page has crashed.
  const prepared = ade.prepare();
  Promise.all([prepared, app.whenReady()])
    .then(async ([core]) => {
      Menu.setApplicationMenu(null);
      session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
      await serveFrames(session.defaultSession, devServer());
      ade.stopOnQuit();
      ade.open(core);
    })
    .catch((error) => {
      // Without a window the app would only stand in the way of its next start.
      dialog.showErrorBox(t().app.doesNotStart, String(error));
      app.exit(1);
    });
} else {
  app.quit();
}
