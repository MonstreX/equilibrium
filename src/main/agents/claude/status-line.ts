import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isWindows } from "@shared/env";
import type { EnvId } from "@shared/types";
import { z } from "zod";
import type { Usage } from "../../accounts/limits";
import { renewFile, STATUS, type Status, type StatusTeller } from "../../accounts/status";
import { joinEnv } from "../../env/paths";
import { runIn } from "../../env/run";
import { mainProfile } from "./folders";

/** Files of a tab, see `resources/shell`: additional settings, and the file with the user's own status line in them. */
const SETTINGS = "status-settings.json";
const OWN_LINE = "status-line";

const limitWindow = z.object({ used_percentage: z.number(), resets_at: z.number().nullish() }).nullish();
const report = z.object({
  session_id: z.string(),
  context_window: z.object({ used_percentage: z.number().nullish() }).nullish(),
  rate_limits: z.object({ five_hour: limitWindow, seven_day: limitWindow }).nullish(),
});

/** What the agent tells its status line. Windows PowerShell saves it in UTF-16. */
export function parseStatus(bytes: Buffer): Status | null {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe;
  let content: unknown;
  try {
    content = JSON.parse(wide ? bytes.toString("utf16le", 2) : bytes.toString("utf8"));
  } catch {
    return null;
  }
  const parsed = report.safeParse(content);
  if (!parsed.success) return null;
  const { session_id: sessionId, context_window: context, rate_limits: limits } = parsed.data;
  const usage: Usage = {};
  for (const [name, limit] of [
    ["fiveHour", limits?.five_hour],
    ["weekly", limits?.seven_day],
  ] as const) {
    if (limit) usage[name] = { usedPercent: limit.used_percentage, resetsAt: (limit.resets_at ?? 0) * 1000 || null };
  }
  return { sessionId, context: context?.used_percentage ?? undefined, usage };
}

const lineSettings = z.looseObject({ command: z.string() });
export type StatusLine = z.infer<typeof lineSettings>;

interface OwnLine {
  file: string;
  line: StatusLine;
}

/** Prints every file with a zero after it, and nothing for a missing one. */
const PRINT_ALL = 'for file; do cat "$file" 2>/dev/null; printf "\\0"; done';

/**
 * The status line the user has set up for this folder or this profile in WSL. The settings of the app come before them.
 * The system itself reads the files: Windows cannot follow the links of Linux, which are usual for settings.
 */
async function ownStatusLine(env: EnvId, profile: string, folder?: string): Promise<OwnLine | undefined> {
  const files = [
    ...(folder ? ["settings.local.json", "settings.json"].map((name) => joinEnv(env, folder, ".claude", name)) : []),
    joinEnv(env, profile, "settings.json"),
  ];
  const { code, stdout, stderr } = await runIn(env, "sh", ["-c", PRINT_ALL, "sh", ...files]);
  if (code !== 0) throw new Error(stderr);
  const texts = stdout.split("\0");
  for (const [index, file] of files.entries()) {
    const line = lineIn(texts[index]);
    if (line) return { file, line };
  }
  return undefined;
}

function lineIn(settings: string): StatusLine | undefined {
  try {
    return lineSettings.safeParse(JSON.parse(settings)?.statusLine).data;
  } catch {
    // There is no such file, or the agent itself tells the user about broken settings.
    return undefined;
  }
}

/** `null` if the system does not answer: its shells will not start either, but everything else has to go on. */
async function ownLine(env: EnvId, profile: string | null, place: string | undefined) {
  if (isWindows(env)) return undefined;
  try {
    return await ownStatusLine(env, profile ?? (await mainProfile(env)), place);
  } catch (error) {
    console.error(`The status line of the user is not known: ${(error as Error).message}`);
    return null;
  }
}

/**
 * Settings that make the agent write its status into `folder`; `null` if there is no command for it. In Windows the agent
 * runs the command in Git Bash or in PowerShell, and only simple commands mean the same in both. A status line of the
 * user cannot be a part of them, so there the scripts leave the settings out.
 */
export function statusSettings(env: EnvId, folder: string, own?: StatusLine): string | null {
  if (isWindows(env)) {
    if (folder.includes("'")) return null;
    const file = join(folder, STATUS).replaceAll("\\", "/");
    return JSON.stringify({ statusLine: { type: "command", command: `findstr.exe '^' > '${file}'` } });
  }
  const file = `"$ADE_RUN_DIR/${STATUS}"`;
  // First the file: a command that does not read its input would break a pipe.
  const command = `cat > ${file}${own ? `\n{\n${own.command}\n} < ${file}` : ""}`;
  return JSON.stringify({ statusLine: { type: "command", ...own, command } });
}

/** Claude Code gives its context and limits to the command of its status line. */
export const statusLine: StatusTeller = {
  provider: "claude",
  parse: parseStatus,
  prepare: async ({ env, folder, profile, place }) => {
    const own = await ownLine(env, profile, place);
    const settings = own === null ? null : statusSettings(env, folder, own?.line);
    if (settings) await renewFile(join(folder, SETTINGS), settings);
    else await rm(join(folder, SETTINGS), { force: true });
    await renewFile(join(folder, OWN_LINE), own?.file ?? "");
  },
};
