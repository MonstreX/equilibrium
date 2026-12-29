// Run by Electron: puts shortcuts of the app on the desktop and into the Start menu.
// Windows shows notifications under the name of the app only if a shortcut in the Start menu has the same id.
const { join } = require("node:path");
const { app, shell } = require("electron");

const [target, name, dataDir] = process.argv.slice(-3);
app.setPath("userData", dataDir);
app.whenReady().then(() => {
  const menu = join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
  const failed = [app.getPath("desktop"), menu].filter((folder) => {
    const options = { target, cwd: join(target, ".."), icon: target, iconIndex: 0, appUserModelId: name };
    return !shell.writeShortcutLink(join(folder, `${name}.lnk`), "create", options);
  });
  for (const folder of failed) console.error(`No shortcut in ${folder}`);
  app.exit(failed.length > 0 ? 1 : 0);
});
