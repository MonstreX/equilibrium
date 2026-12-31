import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Machine, type MachineEvents } from "../../src/main/machines/machine";
import type { Tab, TabState } from "../../src/shared/types";
import { until } from "./harness";
import { CLEAN, corePid, FOLDER, REAL, realTools, there } from "./real-server";

/** Without the window. The tests with it have a stand. */
describe.skipIf(!REAL)("a real server", () => {
  const stages: string[] = [];
  const ready = vi.fn<MachineEvents["ready"]>();
  const receive = vi.fn<MachineEvents["receive"]>();
  const { tools, questions } = realTools();
  const events = {
    ...{ ready, receive, hangs: async () => "end" as const },
    changed: (stage: string) => void stages.push(stage),
  };
  const newMachine = () => new Machine({ id: "m", name: "m", address: REAL, login: "auto" }, tools, events);
  let machine = newMachine();
  let tab: Tab;

  const call = async <T>(method: string, ...args: unknown[]): Promise<T> => {
    const reply = await machine.call(method, args);
    if (!reply.ok) throw new Error(`${method}: ${reply.error}`);
    return reply.value as T;
  };
  const online = () => until("the server is there", async () => machine.stage === "online", 60_000);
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

  it("finds no agent of the owner of the server", async () => {
    for (const provider of ["claude", "codex", "opencode"])
      expect(await call("checkAgent", "linux", provider), provider).toMatchObject({ state: "missing" });
  });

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
