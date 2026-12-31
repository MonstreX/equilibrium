import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Machine, type MachineEvents } from "../../src/main/machines/machine";
import type { AppState, Tab } from "../../src/shared/types";
import { until } from "./harness";
import { CLEAN, corePid, FOLDER, REAL, realTools, there } from "./real-server";

/**
 * What only the administrator of a real server can bring about: a full disk, a system that ends programs with the login,
 * a restart. Only with `ADE_TEST_MACHINE_SUDO`, for a machine that may be restarted and where `sudo` asks nothing. All
 * changes lie in `/run` and are gone with the restart.
 */
const mayChange = REAL !== "" && process.env.ADE_TEST_MACHINE_SUDO === "1";
const SETTING = "/run/systemd/logind.conf.d/equilibrium-test.conf";
const REREAD = "sudo -n systemctl reload systemd-logind || sudo -n systemctl restart systemd-logind";
const WITHOUT = `sudo -n rm -f ${SETTING}; ${REREAD}; sudo -n loginctl disable-linger $(id -un)`;
const UNMOUNT = `pkill -KILL -f '[.]equilibrium-test/'; sleep 1; mountpoint -q ${FOLDER} && sudo -n umount ${FOLDER}; rm -rf ${FOLDER}`;

describe.skipIf(!mayChange)("the system of a real server", () => {
  const ready = vi.fn<MachineEvents["ready"]>();
  const problems: string[] = [];
  const receive = (event: string, payload: unknown) => {
    if (event === "problem") problems.push((payload as { message: string }).message);
  };
  const { tools, questions } = realTools();
  const events = { ready, receive, hangs: async () => "end" as const, changed: () => undefined };
  const machine = new Machine({ id: "m", name: "m", address: REAL, login: "auto" }, tools, events);
  const stage = (wanted: string, ms = 60_000) => until(wanted, async () => machine.stage === wanted, ms);
  const call = async <T>(method: string, ...args: unknown[]): Promise<T> => {
    const reply = await machine.call(method, args);
    if (!reply.ok) throw new Error(`${method}: ${reply.error}`);
    return reply.value as T;
  };
  const isThere = (pid: string) =>
    there(`kill -0 ${pid.split(":")[1]} 2>/dev/null && echo yes || echo no`).then((answer) => answer === "yes");
  const connect = async () => {
    machine.connect();
    await stage("online");
  };
  const leave = async () => {
    machine.disconnect();
    await stage("off");
    // The system does it a moment after the end of the login.
    await new Promise((resolve) => setTimeout(resolve, 3000));
  };

  beforeAll(async () => {
    // Nothing of the machine is to be changed for good.
    expect(await there("loginctl show-user $(id -un) --property=Linger --value")).toBe("no");
    await there(CLEAN).catch(() => undefined);
  });
  // One that has failed leaves nothing for the next.
  afterEach(async () => {
    machine.disconnect();
    await there(`${WITHOUT}; ${UNMOUNT}; true`);
  });
  afterAll(async () => {
    questions.close();
    await there(CLEAN);
  });

  it("without room says so, and the core tells when it cannot save any more", async () => {
    const small = (megabytes: number) =>
      there(`mkdir ${FOLDER} && sudo -n mount -t tmpfs -o size=${megabytes}m,mode=700,uid=$(id -u) none ${FOLDER}`);
    await small(20);
    machine.connect();
    await stage("failed");
    expect(machine.problem).toContain("There is no room left on the server.");
    expect(await there(`ls -d ${FOLDER}/new.* 2>/dev/null | wc -l`)).toBe("0");
    await there(UNMOUNT);
    await small(300);
    await connect();
    await there(`head -c 400M /dev/zero > ${FOLDER}/filler 2>/dev/null; true`);
    await call("updateSettings", { terminalFontSize: 15 });
    await until("the word of it", async () => problems.some((one) => one.includes("not being saved")), 20_000);
    // It goes on, and saves as soon as there is room again.
    await there(`rm ${FOLDER}/filler`);
    await call("updateSettings", { terminalFontSize: 16 });
    await until("the state", async () =>
      (await there(`cat ${FOLDER}/data/state.json || true`)).includes('"terminalFontSize": 16'),
    );
    await machine.quit(20_000);
    await leave();
    await there(UNMOUNT);
  }, 180_000);

  it("ends programs with the login: the user hears of it, and how the agents can go on", async () => {
    const lines = "[Login]\\nKillUserProcesses=yes\\n";
    await there(
      `sudo -n mkdir -p ${SETTING.replace(/\/[^/]*$/, "")}; printf '${lines}' | sudo -n tee ${SETTING}; ${REREAD}`,
    );
    problems.length = 0;
    await connect();
    await until("the warning", async () => problems.some((one) => one.includes("loginctl enable-linger")));
    const first = await corePid();
    await leave();
    expect(await isThere(first)).toBe(false);
    // The command from the warning, as the user would type it.
    const asUser = await there("loginctl enable-linger && echo done || echo refused");
    console.info(`loginctl enable-linger without sudo: ${asUser}`);
    if (asUser !== "done") await there("sudo -n loginctl enable-linger $(id -un)");
    problems.length = 0;
    await connect();
    const second = await corePid();
    await leave();
    expect(await isThere(second)).toBe(true);
    await connect();
    expect(ready.mock.lastCall?.[1]).toBe(true);
    expect(problems.filter((one) => one.includes("enable-linger"))).toEqual([]);
    await machine.quit(20_000);
    await leave();
    await there(WITHOUT);
  }, 180_000);

  it("is restarted: the app waits, comes back by itself and has the tabs", async () => {
    await connect();
    await there(`mkdir -p ${FOLDER}/project`);
    const path = await there(`cd ${FOLDER}/project && pwd`);
    const project = await call<{ id: string }>("addProject", { env: "linux", path });
    const tab = await call<Tab>("openTerminal", project.id, { shell: "linux" });
    await call("termAttach", tab.id, { cols: 100, rows: 30 });
    await call("termWrite", tab.id, "sleep 500\r");
    await until("the work", async () => (await call<Record<string, string>>("getTabStates"))[tab.id] === "working");
    problems.length = 0;
    const started = await there("cat /proc/sys/kernel/random/boot_id");
    // The connection may end before the answer.
    await there("sudo -n systemctl reboot").catch(() => undefined);
    const begin = Date.now();
    await stage("waiting", 90_000);
    await stage("online", 180_000);
    console.info(`Back after the restart in ${Math.round((Date.now() - begin) / 1000)} s`);
    expect(await there("cat /proc/sys/kernel/random/boot_id")).not.toBe(started);
    const [state, kept] = ready.mock.lastCall as [AppState, boolean];
    expect(kept).toBe(false);
    expect(state.tabs.map(({ id }) => id)).toEqual([tab.id]);
    await until("why", async () => problems.some((one) => one.includes("together with the computer")));
    await machine.quit(20_000);
  }, 300_000);
});
