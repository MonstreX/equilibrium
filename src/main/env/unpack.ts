import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv } from "./exec";

/** That of Windows also reads zip files; another one of the same name may come first on PATH. */
const tar = () =>
  process.platform === "win32" ? join(process.env.WINDIR ?? "C:\\Windows", "System32", "tar.exe") : "tar";

const LONGEST_COMPLAINT = 2000;

/**
 * Unpacks what is inside of the only folder of an archive into the folder `to`. The archive is given as the input and the
 * folder as the current one: the tar of Windows loses letters outside of its code page in the paths it is told.
 */
export function unpack(archive: string, to: string): Promise<void> {
  const input = openSync(archive, "r");
  // GNU tar has to be told what the input is packed with, the one of Windows finds it out.
  const packed = archive.endsWith(".gz") ? ["-z"] : [];
  return new Promise<void>((resolve, reject) => {
    const child = spawn(tar(), ["-x", ...packed, "-f", "-", "--strip-components", "1"], {
      cwd: to,
      env: cleanEnv(),
      stdio: [input, "ignore", "pipe"],
      windowsHide: true,
    });
    let said = "";
    child.stderr?.setEncoding("utf8").on("data", (text: string) => {
      said = (said + text).slice(-LONGEST_COMPLAINT);
    });
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve() : reject(new Error(said.trim() || `tar: ${code}`))));
  }).finally(() => closeSync(input));
}
