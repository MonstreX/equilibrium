import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { quoted, textsFor } from "../scripts/setup";
import { listVersion } from "../src/main/env/listed";
import { en } from "../src/shared/texts/en";
import { ru } from "../src/shared/texts/ru";

// PowerShell starts slowly on a busy computer.
vi.setConfig({ testTimeout: 40_000 });

it("gives the installer every text in every language, as NSIS reads it", () => {
  expect(quoted('For $5 "now"\nor later')).toBe('"For $$5 $\\"now$\\"$\\r$\\nor later"');
  const lines = textsFor("App", { English: en.setup, Russian: ru.setup }).split("\n");
  const of = (language: string) =>
    lines.flatMap((line) => line.match(new RegExp(`^LangString (\\S+) \\$\\{LANG_${language}\\} "(.+)"$`))?.[1] ?? []);
  expect(of("ENGLISH")).toEqual(Object.keys(en.setup).map((key) => `own_${key}`));
  expect(of("RUSSIAN")).toEqual(of("ENGLISH"));
  // NSIS takes the first language where that of Windows is not among them.
  expect(lines[0]).toBe('!insertmacro MUI_LANGUAGE "English"');
  expect(lines.filter((line) => line.startsWith("LangString own_remove ")).map((line) => line.split('"')[1])).toEqual([
    "Remove App",
    "Удаление App",
  ]);
});

it.runIf(process.platform === "win32")("tells Windows the version of the app in this folder and of no other", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-listed-"));
  const list = `HKCU:\\Software\\ade-unit-${randomUUID()}`;
  const [own, other] = [join(root, "Мой ü 名"), join(root, "other")];
  const powershell = (script: string) =>
    execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
      ...{ env: { ...process.env, LIST: list, OWN: own, OTHER: other }, encoding: "utf8", windowsHide: true },
    }).trim();
  try {
    powershell(
      "foreach ($name in 'OWN', 'OTHER') { $key = New-Item -Path \"$env:LIST\\$name\" -Force; " +
        "Set-ItemProperty $key.PSPath InstallLocation (Get-Item \"env:$name\").Value; Set-ItemProperty $key.PSPath DisplayVersion '1.0.0' }",
    );
    listVersion(own, "1.1.0", list);
    // A copy that did not come with the installer.
    listVersion(join(root, "none"), "9.9.9", list);
    const told = powershell("'OWN', 'OTHER' | ForEach-Object { (Get-ItemProperty \"$env:LIST\\$_\").DisplayVersion }");
    expect(told.split(/\r?\n/)).toEqual(["1.1.0", "1.0.0"]);
  } finally {
    powershell("Remove-Item -LiteralPath $env:LIST -Recurse");
    rmSync(root, { recursive: true, force: true });
  }
});
