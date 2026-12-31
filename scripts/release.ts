// Builds the app and packs it for others: npm run release
// On Windows an installer and a zip, on Linux a package for Debian and Ubuntu and an archive for the others. They are in the folder `dist`,
// with the file `whats-new.json` that belongs to the release, too: by it the app finds its update (ADR-0013).
//   npm run release -- --only-notes         only that file, once the packages of both systems are in `dist`
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup as en } from "../src/shared/texts/en/setup.ts";
import { setup as ru } from "../src/shared/texts/ru/setup.ts";
import { controlOf } from "./deb.ts";
import { desktopFile, idOf } from "./desktop-file.ts";
import { about, NAME, ROOT } from "./platform.ts";
import { makeSetup } from "./setup.ts";
import { unpackedSize } from "./unpacked.ts";
import { filesOf, NOTES, writeNotes } from "./whats-new.ts";

const DIST = join(ROOT, "dist");
const NAMES = filesOf(NAME, about.version);
const run = (file: string, ...args: string[]) => execFileSync(file, args, { cwd: DIST, stdio: ["ignore", "inherit", "inherit"] });

/** Everything that is in the build goes into one folder of the archive. */
function zip(): string {
  const file = NAMES["windows-x64"];
  rmSync(join(DIST, file), { force: true });
  // The tar of Windows writes zip files, others of the same name do not.
  run(join(process.env.WINDIR ?? "C:\\Windows", "System32", "tar.exe"), "-a", "-c", "-f", file, NAME);
  return file;
}

/** For the first installation only: the app updates itself from the zip, so `whats-new.json` does not name it. */
async function setup(): Promise<string> {
  const file = `${NAME}-${about.version}-windows-x64-setup.exe`;
  rmSync(join(DIST, file), { force: true });
  const { version, author, homepage } = about;
  const [build, out] = [join(DIST, NAME), join(DIST, file)];
  const facts = { name: NAME, program: `${NAME}.exe`, version, publisher: author.replace(/ <.*/, ""), page: homepage };
  await makeSetup({ ...facts, build, out, texts: { English: en.setup, Russian: ru.setup } });
  return file;
}

function tarGz(): string {
  const file = NAMES["linux-x64"];
  run("tar", "--owner=0", "--group=0", "-czf", file, NAME);
  return file;
}

function deb(): string {
  const file = NAMES["linux-x64-deb"];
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
  // So the part with the facts is packed as `gz`, which `unpacked.ts` can read on every system.
  run("dpkg-deb", "--root-owner-group", "--no-uniform-compression", "--build", root, file);
  rmSync(root, { recursive: true, force: true });
  return file;
}

async function pack(): Promise<void> {
  execFileSync(process.execPath, [join(import.meta.dirname, "package.ts"), "--only-build"], { cwd: ROOT, stdio: "inherit" });
  const files = process.platform === "win32" ? [await setup(), zip()] : [deb(), tarGz()];
  for (const file of files) console.log(`${join(DIST, file)}, ${Math.round(statSync(join(DIST, file)).size / 1048576)} MB`);
}

if (!process.argv.includes("--only-notes")) await pack();
const missing = await writeNotes(join(ROOT, "resources", NOTES), DIST, { name: NAME, version: about.version }, unpackedSize);
console.log(join(DIST, NOTES));
for (const file of missing) console.log(`Not in it yet: ${file}. Put it into dist, then: npm run release -- --only-notes`);
