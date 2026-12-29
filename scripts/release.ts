// Builds the app and packs it for others: npm run release
// On Windows a zip, on Linux a package for Debian and Ubuntu and an archive for the others. They are in the folder `dist`.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { controlOf } from "./deb.ts";
import { desktopFile, idOf } from "./desktop-file.ts";
import { about, NAME, ROOT } from "./platform.ts";

const DIST = join(ROOT, "dist");
const run = (file: string, ...args: string[]) => execFileSync(file, args, { cwd: DIST, stdio: ["ignore", "inherit", "inherit"] });

/** Everything that is in the build goes into one folder of the archive. */
function zip(): string {
  const file = `${NAME}-${about.version}-windows-x64.zip`;
  rmSync(join(DIST, file), { force: true });
  // The tar of Windows writes zip files, others of the same name do not.
  run(join(process.env.WINDIR ?? "C:\\Windows", "System32", "tar.exe"), "-a", "-c", "-f", file, NAME);
  return file;
}

function tarGz(): string {
  const file = `${NAME}-${about.version}-linux-x64.tar.gz`;
  run("tar", "--owner=0", "--group=0", "-czf", file, NAME);
  return file;
}

function deb(): string {
  const file = `${idOf(NAME)}_${about.version}_amd64.deb`;
  const root = join(DIST, "deb");
  const [app, menu, facts] = [join(root, "opt", NAME), join(root, "usr", "share", "applications"), join(root, "DEBIAN")];
  rmSync(root, { recursive: true, force: true });
  for (const folder of [app, menu, facts]) mkdirSync(folder, { recursive: true });
  cpSync(join(DIST, NAME), app, { recursive: true });
  // Where the system does not let every program make a sandbox, as in Ubuntu, Chromium needs this one with the rights of root.
  chmodSync(join(app, "chrome-sandbox"), 0o4755);
  writeFileSync(join(menu, `${idOf(NAME)}.desktop`), desktopFile(NAME, `/opt/${NAME}/${idOf(NAME)}`));
  const kilobytes = Number.parseInt(execFileSync("du", ["-sk", app], { encoding: "utf8" }), 10);
  writeFileSync(join(facts, "control"), controlOf({ ...about, name: idOf(NAME) }, kilobytes));
  run("dpkg-deb", "--root-owner-group", "--build", root, file);
  rmSync(root, { recursive: true, force: true });
  return file;
}

execFileSync(process.execPath, [join(import.meta.dirname, "package.ts"), "--only-build"], { cwd: ROOT, stdio: "inherit" });
const files = process.platform === "win32" ? [zip()] : [deb(), tarGz()];
for (const file of files) console.log(`${join(DIST, file)}, ${Math.round(statSync(join(DIST, file)).size / 1048576)} MB`);
