import { join } from "node:path";
import { t } from "@shared/texts";
import type { ShellInfo } from "@shared/types";
import type { Launch } from "./host-contract";
import { loadScript } from "./paths";
import { findGitBash, findPwsh } from "./windows-programs";

export async function shells(): Promise<ShellInfo[]> {
  const found: ShellInfo[] = [{ id: "powershell", name: "PowerShell", env: "win" }];
  if (findPwsh()) found.push({ id: "pwsh", name: "PowerShell 7", env: "win" });
  found.push({ id: "cmd", name: "cmd", env: "win" });
  if (await findGitBash()) found.push({ id: "gitbash", name: "Git Bash", env: "win" });
  return found;
}

export async function launch(shell: string, cwd: string, scripts: string): Promise<Launch> {
  if (shell === "cmd") {
    // It cannot start in a network folder, and would go on in the folder of Windows.
    if (cwd.startsWith("\\\\")) throw new Error(t().shell.noCmdInNetwork);
    return { file: "cmd.exe", args: [], cwd };
  }
  if (shell === "gitbash") {
    const bash = await findGitBash();
    if (!bash) throw new Error(t().shell.noGitBash);
    return { file: bash, args: ["--rcfile", join(scripts, "ade.bash").replaceAll("\\", "/"), "-i"], cwd };
  }
  const file = shell === "powershell" ? "powershell.exe" : shell === "pwsh" ? findPwsh() : undefined;
  if (file === undefined) throw new Error(t().shell.unknown(shell));
  if (file === null) throw new Error(t().shell.noPwsh);
  return { file, args: ["-NoLogo", "-NoExit", "-Command", loadScript(join(scripts, "ade.ps1"))], cwd };
}
