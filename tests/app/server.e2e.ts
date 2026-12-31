import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { run } from "../../src/main/env/exec";
import { connectSsh, findSsh, keyProblem } from "../../src/main/env/ssh";
import { Machine, type MachineEvents, type Tools } from "../../src/main/machines/machine";
import { NodeFiles } from "../../src/main/machines/node-files";
import { Questions } from "../../src/main/machines/questions";
import type { Tab, TabState } from "../../src/shared/types";
import { until } from "./harness";

/**
 * A real server without the window: `ADE_TEST_MACHINE` is its name in the file of `ADE_SSH_CONFIG`. Everything lies in a
 * folder of its own below the home folder there, and is deleted at the end. The tests with the window have a stand.
 */
const name = process.env.ADE_TEST_MACHINE ?? "";
const FOLDER = ".equilibrium-test";
const ROOT = resolve(import.meta.dirname, "../..");
const ssh = findSsh() ?? "ssh";

/** Also what a run that was cut off has left. The brackets keep the pattern from finding the line itself. */
const CLEAN = `pkill -KILL -f '[.]equilibrium-test/' ; rm -rf ${FOLDER}`;

/** Runs a line on the server beside the app. */
async function there(line: string): Promise<string> {
  const args = ["-F", process.env.ADE_SSH_CONFIG ?? "", "-o", "BatchMode=yes", name, line];
  const { code, stdout, stderr } = await run(ssh, args, { timeout: 30_000 });
  if (code !== 0) throw new Error(stderr);
  return stdout.trim();
}

describe.skipIf(!name)("a real server", () => {
  const stages: string[] = [];
  const ready = vi.fn<MachineEvents["ready"]>();
  const receive = vi.fn<MachineEvents["receive"]>();
  const questions = new Questions(join(ROOT, "resources", "ssh", "ask.cjs"), () => undefined);
  // Beside the project: it is large, and the same for every run.
  const nodes = new NodeFiles(join(ROOT, "test-results", "machines"), fetch);
  const tools: Tools = {
    questions,
    keyProblem,
    connect: (way, line, ask) => connectSsh(ssh, way, line, ask),
    files: { app: join(ROOT, "out", "machine.tar.gz"), node: (cpu) => nodes.get(cpu) },
    boot: () => ({ build: "test-build", folder: FOLDER, data: "data", language: "en" }),
  };
  const events = {
    ...{ ready, receive, hangs: async () => "end" as const },
    changed: (stage: string) => void stages.push(stage),
  };
  const newMachine = () => new Machine({ id: "m", name: "m", address: name, login: "auto" }, tools, events);
  let machine = newMachine();
  let tab: Tab;

  const call = async <T>(method: string, ...args: unknown[]): Promise<T> => {
    const reply = await machine.call(method, args);
    if (!reply.ok) throw new Error(`${method}: ${reply.error}`);
    return reply.value as T;
  };
  const online = () => until("the server is there", async () => machine.stage === "online", 60_000);
  const corePid = () => there(`grep -o '"pid":[0-9]*' ${FOLDER}/data/core.json`);
  const printed = () =>
    receive.mock.calls
      .filter(([event]) => event === "termData")
      .map(([, payload]) => (payload as { data: string }).data)
      .join("");

  beforeAll(async () => {
    await there(CLEAN);
  });
  afterAll(async () => {
    await machine.quit(20_000).catch(() => undefined);
    machine.disconnect();
    questions.close();
    await there(CLEAN);
  });

  it("gets the core without any preparation", async () => {
    const begin = Date.now();
    machine.connect();
    await online();
    console.info(`Set up in ${((Date.now() - begin) / 1000).toFixed(1)} s`);
    expect(stages).toEqual(["connecting", "installing", "online"]);
    expect(ready).toHaveBeenCalledWith(expect.objectContaining({ projects: [] }), false);
    // Nobody else on the server may look into it.
    expect(await there(`stat -c %a ${FOLDER} ${FOLDER}/data ${FOLDER}/app/test-build`)).toBe("700\n700\n700");
    expect(await there(`ls -d ${FOLDER}/new.* 2>/dev/null | wc -l`)).toBe("0");
  }, 90_000);

  it("runs a terminal there", async () => {
    await there(`mkdir -p ${FOLDER}/project`);
    const path = await there(`cd ${FOLDER}/project && pwd`);
    const project = await call<{ id: string }>("addProject", { env: "linux", path });
    tab = await call<Tab>("openTerminal", project.id, { shell: "linux" });
    await call("termAttach", tab.id, { cols: 100, rows: 30 });
    await until(
      "the shell waits",
      async () => (await call<Record<string, TabState>>("getTabStates"))[tab.id] === "idle",
    );
    await call("termWrite", tab.id, "touch made; echo $((20+3)) $(uname -s); sleep 300\r");
    await until("the answer", async () => printed().includes("23 Linux"));
    // As in any other terminal there, and not as private as the folder of the app.
    await there("touch made");
    expect(await there(`stat -c %a ${FOLDER}/project/made`)).toBe(await there("stat -c %a made; rm made"));
  });

  it("finds the same core after the connection has broken", async () => {
    const before = await corePid();
    stages.length = 0;
    // What a broken network looks like from here: the connection is gone, and nobody has said goodbye.
    await there("pkill -KILL -f '[.]equilibrium-test/.*/relay.js'");
    await until("the connection is noticed", async () => stages.includes("waiting"));
    await online();
    expect(stages).toEqual(["waiting", "connecting", "online"]);
    expect(ready.mock.lastCall?.[1]).toBe(true);
    expect(await corePid()).toBe(before);
    expect((await call<Record<string, TabState>>("getTabStates"))[tab.id]).toBe("working");
  });

  it("leaves the core at work when the app goes, and tells the first window about a second one", async () => {
    const before = await corePid();
    const first = machine;
    machine = newMachine();
    machine.connect();
    await until("the second window", async () => machine.stage === "online");
    await until("the first one knows", async () => first.stage === "taken");
    machine.disconnect();
    await until("the end", async () => machine.stage === "off");
    expect(await corePid()).toBe(before);
    machine.connect();
    await online();
    expect(ready.mock.lastCall?.[1]).toBe(true);
  });

  it("ends everything there if it shall", async () => {
    const pid = (await corePid()).split(":")[1];
    await machine.quit(20_000);
    machine.disconnect();
    await until(
      "the core is gone",
      async () => (await there(`kill -0 ${pid} 2>/dev/null && echo runs || echo gone`)) === "gone",
    );
    expect(await there("pgrep -fc '[s]leep 300' || true")).toBe("0");
  });
});
