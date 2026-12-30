// Builds the app as a folder of its own and installs it, or updates the installed one.
//   npm run package                         into %LOCALAPPDATA%\Programs\Equilibrium, on Linux into ~/.local/share/Equilibrium/app
//   npm run package -- --to <folder>        into another folder, without shortcuts
//   npm run package -- --only-build         only dist/Equilibrium
//   npm run package -- --shortcuts          makes the shortcuts again, the first installation does it by itself
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isBuiltin } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { ABOUT, install, runningFrom } from "../src/main/env/installation.ts";
import { noticesOf } from "./notices.ts";
import { about, ELECTRON, NAME, ROOT } from "./platform.ts";
import { linux } from "./platform-linux.ts";
import { windows } from "./platform-windows.ts";

const platform = process.platform === "win32" ? windows : linux;
const BUILD = join(ROOT, "dist", NAME);
const START_MS = 40_000;
/** The build that is tried asks nobody for a newer version. */
const NOBODY = "http://127.0.0.1:9/";

const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };

const say = (text: string) => console.log(text);

/** The packages the built code asks for by their names. */
function imported(): string[] {
  const names = globSync("out/main/**/*.js", { cwd: ROOT }).flatMap((file) => {
    const text = readFileSync(join(ROOT, file), "utf8");
    return [...text.matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*"([^"./][^"]*)"/g)].map(
      ([, name = ""]) => name,
    );
  });
  const packages = names.filter((name) => !isBuiltin(name) && name !== "electron");
  return [
    ...new Set(
      packages.map((name) =>
        name
          .split("/")
          .slice(0, name.startsWith("@") ? 2 : 1)
          .join("/"),
      ),
    ),
  ];
}

/** The folder of a package as the code in `from` finds it. */
function find(name: string, from: string): string | undefined {
  for (let folder = from; folder.startsWith(ROOT); folder = dirname(folder)) {
    const place = join(folder, "node_modules", name);
    if (existsSync(join(place, "package.json"))) return place;
  }
  return undefined;
}

/** The folders of these packages and of all they need. The agents are the ones the user has installed, so theirs stay out. */
function needed(names: string[]): Set<string> {
  const found = new Set<string>();
  const add = (name: string, from: string, isOptional: boolean): void => {
    if (/claude-agent-sdk-/.test(name)) return;
    const folder = find(name, from);
    if (!folder && !isOptional) throw new Error(`${name} is not installed, ${from} needs it`);
    if (!folder || found.has(folder)) return;
    found.add(folder);
    const { dependencies, optionalDependencies, peerDependencies } = JSON.parse(
      readFileSync(join(folder, "package.json"), "utf8"),
    );
    for (const one of Object.keys(dependencies ?? {})) add(one, folder, one in (optionalDependencies ?? {}));
    for (const one of Object.keys({ ...optionalDependencies, ...peerDependencies })) add(one, folder, true);
  };
  for (const name of names) add(name, ROOT, false);
  return found;
}

/** Without what is there for other systems, and for those who look for defects in the libraries. */
const isUseful = (file: string) =>
  !/\.(?:pdb|map|d\.[cm]?ts)$/.test(file) &&
  (basename(dirname(file)) !== "prebuilds" || basename(file) === `${process.platform}-${process.arch}`);

/** What the app is built from. An archive of the sources knows nothing of it. */
function sources(): { commit?: string; changed?: boolean } {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return { commit: git("rev-parse", "--short", "HEAD"), changed: git("status", "--porcelain") !== "" };
  } catch {
    say("Without git the build does not know its commit.");
    return {};
  }
}

function assemble(): void {
  rmSync(BUILD, { recursive: true, force: true });
  cpSync(ELECTRON, BUILD, { recursive: true, filter: (file) => !/debug\.log$|default_app\.asar$/.test(file) });
  // The licence of Electron has the name that ours needs.
  renameSync(join(BUILD, "LICENSE"), join(BUILD, "LICENSE.electron.txt"));
  cpSync(join(ROOT, "LICENSE"), join(BUILD, "LICENSE"));
  const libraries = [...needed(Object.keys(about.dependencies))];
  writeFileSync(join(BUILD, "THIRD-PARTY.txt"), noticesOf(libraries, ROOT));
  cpSync(join(ROOT, "README.md"), join(BUILD, "README.md"));
  const program = join(BUILD, platform.program);
  renameSync(join(BUILD, platform.electron), program);
  platform.brand(program);
  const app = join(BUILD, "resources", "app");
  for (const name of ["out", "resources"]) cpSync(join(ROOT, name), join(app, name), { recursive: true });
  for (const folder of needed(imported())) {
    // A package inside of another one is found by itself and copied to its own place.
    const filter = (file: string) => isUseful(file) && (file === folder || basename(file) !== "node_modules");
    cpSync(folder, join(app, folder.slice(ROOT.length + 1)), { recursive: true, filter });
  }
  const { name, productName, version, main, type } = about;
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, productName, version, main, type }, null, 2));
  writeFileSync(join(BUILD, ABOUT), JSON.stringify({ version, ...sources(), built: new Date().toISOString() }, null, 2));
}

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address ? address.port : 0));
    });
  });
}

/** Starts the finished folder on a desktop that nobody sees, with empty data, and waits for its window. */
async function tryOut(): Promise<void> {
  const data = mkdtempSync(join(tmpdir(), "equilibrium-check-"));
  const port = await freePort();
  // Somewhere else than in the project: nothing of it may be needed.
  // The profiles of the user's agents are out of reach.
  const homes = { USERPROFILE: data, HOME: data, APPDATA: data, ADE_WSL_HOME: "/nonexistent" };
  const env = { ...process.env, ...homes, ADE_DATA_DIR: join(data, "data"), ADE_UPDATE_SOURCE: NOBODY };
  const [file, args] = platform.outOfSight(join(BUILD, platform.program), [`--remote-debugging-port=${port}`]);
  const run = spawn(file, args, { env, cwd: data, stdio: "inherit" });
  const ended = new Promise<never>((_, fail) => run.once("exit", (code) => fail(new Error(`It has ended: ${code}`))));
  ended.catch(() => undefined);
  const look = async () => {
    for (;;) {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
      const page = browser?.contexts()[0]?.pages()[0];
      if (!browser || !page) {
        await browser?.close();
        await new Promise((done) => setTimeout(done, 200));
        continue;
      }
      await page.waitForSelector(".workspace", { timeout: START_MS });
      return browser.newBrowserCDPSession();
    }
  };
  const late = new Promise<never>((_, fail) => {
    setTimeout(() => fail(new Error("The window has not come")), START_MS).unref();
  });
  try {
    const session = await Promise.race([look(), ended, late]);
    // Only now its end is no failure any more. It may come before the answer to this.
    session.send("Browser.close").catch(() => undefined);
    await Promise.race([ended.catch(() => undefined), late]);
  } finally {
    // Only what runs from the folder that has just been made. After a crash its core still does.
    for (const { id } of runningFrom([BUILD])) end(id);
    try {
      rmSync(data, REMOVE);
    } catch (error) {
      // It must not take the place of the reason why the app has not started.
      console.error(`Left behind: ${data}. ${(error as Error).message}`);
    }
  }
}

function end(id: number): void {
  try {
    process.kill(id);
  } catch {
    // It has ended by itself, with the one before it.
  }
}

function addShortcuts(target: string): void {
  const data = mkdtempSync(join(tmpdir(), "equilibrium-check-"));
  try {
    platform.addShortcuts(join(target, platform.program), data);
  } catch (cause) {
    const again = "Try once more: npm run package -- --shortcuts";
    throw new Error(`The app is installed, but its shortcuts could not be made. ${again}`, { cause });
  } finally {
    rmSync(data, REMOVE);
  }
}

const args = process.argv.slice(2);
const other = args.includes("--to") ? args[args.indexOf("--to") + 1] : undefined;
if (args.includes("--to") && !other) throw new Error("--to needs a folder");
const target = resolve(other ?? platform.home);
platform.ready();

say("Building…");
execFileSync(process.execPath, [join(ROOT, "node_modules", "electron-vite", "bin", "electron-vite.js"), "build"], {
  ...{ cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] },
});
assemble();
say("Starting it out of sight…");
await tryOut();
if (args.includes("--only-build")) {
  say(`Ready: ${BUILD}`);
} else {
  // The folder for the programs of the user is made with the first installation.
  if (!other) mkdirSync(dirname(target), { recursive: true });
  const isUpdate = install(BUILD, target);
  // Later the user may have moved or deleted them.
  if (args.includes("--shortcuts") || (!isUpdate && !other)) addShortcuts(target);
  say(isUpdate ? `Updated: ${target}. The build before it: ${target}.previous` : `Installed: ${target}`);
}
