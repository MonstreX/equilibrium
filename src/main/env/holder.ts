import { distroOf } from "@shared/env";
import type { EnvId } from "@shared/types";
import { type Holder, host } from "./host";
import { heldInLinux } from "./linux-holder";
import { runIn } from "./run";

/** The user waits for the sentence with the answer. */
const LOOK_MS = 8000;

/** Programs between the one that holds a file and the one the user sees; they say nothing to the user. */
const BETWEEN =
  /^(node|npm|cmd|powershell|pwsh|bash|dash|ash|sh|zsh|fish|m?ksh.*|busybox|conhost|openconsole|wsl|wslhost|init.*|systemd|login|sshd.*|sudo|su|tmux.*|screen.*|relay.*|sessionleader|explorer|sihost|svchost|services|wininit|winlogon)$/i;

/** Who has locked a file, or nothing if nobody can tell. */
export async function holderOf(env: EnvId, file: string): Promise<Holder | undefined> {
  try {
    if (!distroOf(env)) return await host.heldBy(file, LOOK_MS);
    return await heldInLinux(file, (command, args, input) => runIn(env, command, args, { input, timeout: LOOK_MS }));
  } catch (error) {
    console.error(`Could not find out who holds ${file}: ${(error as Error).message}`);
    return undefined;
  }
}

/** The name of the program the user knows; `own` is that of the program which holds the file itself. */
export function nameOf({ programs }: Holder, own: RegExp): string | undefined {
  const plain = (file: string) => file.replace(/\.exe$/i, "");
  const seen = programs.find(({ file }) => !BETWEEN.test(plain(file)) && !own.test(plain(file)));
  return seen && (seen.title.trim() || plain(seen.file));
}
