import { type ChildProcess, execFile } from "node:child_process";

export type Vars = Record<string, string | null | undefined>;

/** The app may itself be started from an agent's terminal; its variables must not leak into ours. */
const INHERITED =
  /^(CLAUDECODE$|CLAUDE_CONFIG_DIR$|CLAUDE_CODE_|CLAUDE_PID$|CODEX_HOME$|WARP_|NO_COLOR$|ELECTRON_|GIT_EDITOR$|GIT_TERMINAL_PROMPT$)/;

export function cleanEnv(vars: Vars = {}): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !INHERITED.test(key)) result[key] = value;
  }
  for (const [key, value] of Object.entries(vars)) {
    // Windows usually writes `Path`. With `PATH` next to it a program would see the old value.
    for (const known of Object.keys(result)) if (known.toUpperCase() === key.toUpperCase()) delete result[known];
    if (value !== null && value !== undefined) result[key] = value;
  }
  return result;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  /** The program was ended because it had printed more than `maxBuffer`; `stdout` is the beginning. */
  cut?: boolean;
}

/** Why a program has not answered. If it said nothing itself, `stderr` holds only the whole command, maybe a long one. */
export const whyFailed = ({ stderr }: RunResult): string =>
  stderr.startsWith("Command failed:") ? "it said nothing, or not in time" : stderr.trim().slice(0, 500);

export interface RunOptions {
  cwd?: string;
  input?: string;
  timeout?: number;
  maxBuffer?: number;
  env?: Record<string, string>;
  /** Gets the program right after its start, for whoever may want to end it. */
  started?(child: ChildProcess): void;
}

export function run(file: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let inputError = "";
    const child = execFile(
      file,
      args,
      {
        cwd: options.cwd,
        env: options.env ?? cleanEnv({ WSL_UTF8: "1" }),
        timeout: options.timeout ?? 20_000,
        maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
        windowsHide: true,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        const cut = (error as NodeJS.ErrnoException | null)?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
        resolve({ code, stdout, stderr: stderr || error?.message || inputError, ...(cut ? { cut } : {}) });
      },
    );
    options.started?.(child);
    // The program may exit without reading its input; its exit code decides, the reason is only reported.
    child.stdin?.on("error", (error) => {
      inputError = error.message;
    });
    child.stdin?.end(options.input ?? "");
  });
}
