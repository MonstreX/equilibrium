import { spawn } from "node:child_process";
import { userInfo } from "node:os";

const PATIENCE_MS = 10_000;
/** In two parts: a shell that prints what it runs must not print the whole mark. */
const MARK = ["--equilibrium", "-variables--"] as const;
const SAY_MARK = `printf '%s%s' '${MARK[0]}' '${MARK[1]}'`;
/** They belong to the shell that has been asked, not to the user. */
const OWN = new Set(["_", "PWD", "OLDPWD", "SHLVL"]);

/** Without any language a shell counts bytes instead of letters, and names in other alphabets break in it. */
export function withEncoding(variables: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { LC_ALL, LC_CTYPE, LANG } = variables;
  return LC_ALL || LC_CTYPE || LANG ? variables : { ...variables, LANG: "C.UTF-8" };
}

/**
 * The variables of a terminal of the user in Linux. A program that was not started from one does not have the PATH that
 * the files of the shell make, for example of nvm. Empty if the shell does not tell in time.
 */
export function loginVariables(patience = PATIENCE_MS): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    const child = spawn(userInfo().shell || "/bin/sh", ["-l", "-i", "-c", `${SAY_MARK}; env -0; ${SAY_MARK}`], {
      stdio: ["ignore", "pipe", "ignore"],
      // A group of its own, so that what its files have started ends with it.
      detached: true,
    });
    let text = "";
    const done = (variables: Record<string, string>) => {
      clearTimeout(timer);
      child.stdout.destroy();
      resolve(variables);
    };
    // Not `timeout` of spawn: a program that the files of the shell have started would keep the output open.
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // It has ended by itself.
      }
      done({});
    }, patience);
    child.stdout.setEncoding("utf8").on("data", (more) => {
      text += more;
      const [, told, end] = text.split(MARK.join(""));
      if (told === undefined || end === undefined) return;
      const variables = told.split("\0").flatMap((line) => {
        const at = line.indexOf("=");
        return at > 0 && !OWN.has(line.slice(0, at)) ? [[line.slice(0, at), line.slice(at + 1)] as const] : [];
      });
      done(Object.fromEntries(variables));
    });
    child.once("error", () => done({}));
    child.once("close", () => done({}));
  });
}
