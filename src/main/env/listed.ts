import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

/** What Windows shows under "Installed apps" for this user. */
const LIST = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall";

const SCRIPT =
  "Get-ChildItem -LiteralPath $env:LIST | Where-Object { $_.GetValue('InstallLocation') -eq $env:FOLDER } | " +
  "ForEach-Object { Set-ItemProperty -LiteralPath $_.PSPath -Name DisplayVersion -Value $env:VERSION }";

/**
 * After an update: the list of installed apps tells the new version of the app in this folder. A copy that did not come with
 * the installer (`scripts/setup.nsi`) is not in it, and nothing happens.
 */
export function listVersion(folder: string, version: string, list = LIST): void {
  if (process.platform !== "win32") return;
  const env = { ...process.env, LIST: list, FOLDER: resolve(folder), VERSION: version };
  execFileSync("powershell.exe", ["-NoProfile", "-Command", SCRIPT], { env, windowsHide: true, stdio: "ignore" });
}
