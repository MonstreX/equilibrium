// Makes the installer for Windows from a finished folder of the app (ADR-0017). `release.ts` uses it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// The tests import this file, so it imports nothing of ours: that needs endings which TypeScript refuses there.
const ROOT = resolve(import.meta.dirname, "..");
const TOOLS = join(ROOT, "dist", "tools");

/** The compiler is fetched once and kept in `dist/tools`: it is not installed, and only this very file is taken. */
const NSIS = {
  version: "3.13",
  url: "https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip",
  sha256: "ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8",
};

/** By the names that NSIS has for the languages. The first one is taken if that of Windows is not among them. */
export type SetupTexts = Record<string, Record<string, string | ((name: string) => string)>>;

export interface Setup {
  /** The name for people, of the folder, the shortcuts, the entry in the list of apps and the folder with the data. */
  name: string;
  /** The app in the build. The shortcuts start the small program beside it, see `start.cs`. */
  program: string;
  version: string;
  publisher: string;
  page: string;
  /** The folder with the finished app. */
  build: string;
  /** The installer that is made. */
  out: string;
  texts: SetupTexts;
}

/** A text as NSIS reads it between double quotes. */
export const quoted = (text: string): string =>
  `"${text.replaceAll("$", "$$$$").replaceAll('"', '$\\"').replaceAll("\r", "").replaceAll("\n", "$\\r$\\n")}"`;

export function textsFor(name: string, all: SetupTexts): string {
  const lines = Object.entries(all).flatMap(([language, texts]) => [
    `!insertmacro MUI_LANGUAGE "${language}"`,
    `!insertmacro Describe \${LANG_${language.toUpperCase()}}`,
    ...Object.entries(texts).map(([key, text]) => {
      const words = typeof text === "function" ? text(name) : text;
      return `LangString own_${key} \${LANG_${language.toUpperCase()}} ${quoted(words)}`;
    }),
  ]);
  return `${lines.join("\n")}\n`;
}

/** Every file of the build but its description, which `setup.nsi` puts there last. Further down that name means nothing. */
function filesIn(build: string, about: string): string {
  const entries = readdirSync(build, { withFileTypes: true }).filter(({ name }) => name !== about);
  const folders = entries.filter((entry) => entry.isDirectory()).map(({ name }) => name);
  const files = entries.filter((entry) => entry.isFile()).map(({ name }) => name);
  const lines = [
    ...folders.flatMap((name) => [`SetOutPath "$INSTDIR.new\\${name}"`, `File /r "${join(build, name)}\\*"`]),
    'SetOutPath "$INSTDIR.new"',
    ...files.map((name) => `File "${join(build, name)}"`),
  ];
  return `${lines.join("\n")}\n`;
}

/** The compiler of NSIS. */
export async function nsis(): Promise<string> {
  const folder = join(TOOLS, `nsis-${NSIS.version}`);
  const program = join(folder, "makensis.exe");
  if (existsSync(program)) return program;
  mkdirSync(TOOLS, { recursive: true });
  // A place of its own for every run: tests may ask for it side by side.
  const work = mkdtempSync(join(TOOLS, "nsis-"));
  try {
    const answer = await fetch(NSIS.url, { signal: AbortSignal.timeout(120_000) });
    if (!answer.ok) throw new Error(`NSIS cannot be fetched: ${answer.status} from ${NSIS.url}`);
    const bytes = Buffer.from(await answer.arrayBuffer());
    const sum = createHash("sha256").update(bytes).digest("hex");
    if (sum !== NSIS.sha256) throw new Error(`${NSIS.url} is not the file it was: its sum is ${sum}`);
    writeFileSync(join(work, "nsis.zip"), bytes);
    const tar = join(process.env.WINDIR ?? "C:\\Windows", "System32", "tar.exe");
    execFileSync(tar, ["-x", "-f", "nsis.zip"], { cwd: work });
    if (!existsSync(program)) renameSync(join(work, `nsis-${NSIS.version}`), folder);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  return program;
}

function kilobytesOf(folder: string): number {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  const bytes = entries.reduce((sum, { parentPath, name }) => sum + statSync(join(parentPath, name)).size, 0);
  return Math.ceil(bytes / 1024);
}

export async function makeSetup({ name, program, version, publisher, page, build, out, texts: words }: Setup): Promise<void> {
  const compiler = await nsis();
  const work = mkdtempSync(join(TOOLS, "setup-"));
  try {
    const [texts, files] = [join(work, "texts.nsh"), join(work, "files.nsh")];
    writeFileSync(texts, textsFor(name, words));
    writeFileSync(files, filesIn(build, "build.json"));
    const values = {
      ...{ NAME: name, PROGRAM: program, START: program.replace(/\.exe$/, "Start.exe"), VERSION: version, PUBLISHER: publisher, PAGE: page, BUILD: build, OUT: out },
      ...{ TEXTS: texts, FILES: files, ICON: join(ROOT, "resources", "logo", "equilibrium.ico") },
      PICTURE: join(ROOT, "scripts", "setup.bmp"),
      COPYRIGHT: readFileSync(join(ROOT, "LICENSE"), "utf8").match(/^Copyright.*$/m)?.[0] ?? publisher,
      KILOBYTES: String(kilobytesOf(build)),
    };
    const defines = Object.entries(values).map(([key, value]) => `/D${key}=${value}`);
    // A warning is an error: a text that is missing in a language is only a warning for NSIS.
    execFileSync(compiler, ["/V2", "/WX", "/INPUTCHARSET", "UTF8", ...defines, join(ROOT, "scripts", "setup.nsi")], {
      stdio: ["ignore", "inherit", "inherit"],
    });
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
