import { join, resolve } from "node:path";
import { run } from "../../src/main/env/exec";
import { connectSsh, findSsh, freePort, keyProblem } from "../../src/main/env/ssh";
import type { Tools } from "../../src/main/machines/machine";
import { NodeFiles } from "../../src/main/machines/node-files";
import { Questions } from "../../src/main/machines/questions";

/**
 * A real server without the window: `ADE_TEST_MACHINE` is its name in the file of `ADE_SSH_CONFIG`. Everything lies in a
 * folder of its own below the home folder there, and is deleted at the end. For the tests and the core that folder is the
 * home: whoever owns the server may have agents there, and neither these nor their profiles are to be found.
 */
export const REAL = process.env.ADE_TEST_MACHINE ?? "";
export const FOLDER = ".equilibrium-test";
const HOME = ".equilibrium-home";
// The files of the system set PATH anew for a login shell, and agents may stand in `/usr/local/bin`, too.
const AT_HOME = [
  `mkdir -p ${HOME} && cd ${HOME}`,
  'export HOME="$PWD" PATH=/usr/bin:/bin && echo "PATH=$PATH" > .profile || exit 1;',
].join(" && ");
const ROOT = resolve(import.meta.dirname, "../..");
const ssh = findSsh() ?? "ssh";

/** Also what a run that was cut off has left. The brackets keep the pattern from finding the line itself. */
export const CLEAN = `pkill -KILL -f '[.]equilibrium-test/' ; rm -rf ${FOLDER} "$HOME/../${HOME}"`;

/** Runs a line on the server beside the app. */
export async function there(line: string, timeout = 30_000): Promise<string> {
  const options = ["-F", process.env.ADE_SSH_CONFIG ?? "", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"];
  const { code, stdout, stderr } = await run(ssh, [...options, REAL, `${AT_HOME} ${line}`], { timeout });
  if (code !== 0) throw new Error(stderr);
  return stdout.trim();
}

export const corePid = () => there(`grep -o '"pid":[0-9]*' ${FOLDER}/data/core.json`);

/** What `Machine` works with in the app. */
export function realTools(): { tools: Tools; questions: Questions } {
  const questions = new Questions(join(ROOT, "resources", "ssh", "ask.cjs"), () => undefined);
  // Beside the project: it is large, and the same for every run.
  const nodes = new NodeFiles(join(ROOT, "test-results", "machines"), (url, signal) => fetch(url, { signal }));
  const tools: Tools = {
    ...{ questions, keyProblem, freePort },
    connect: (way, line, ask) => connectSsh(ssh, way, `${AT_HOME} ${line}`, ask),
    files: { app: join(ROOT, "out", "machine.tar.gz"), node: (cpu) => nodes.get(cpu) },
    boot: () => ({ build: "test-build", folder: FOLDER, data: "data", language: "en" }),
  };
  return { tools, questions };
}
