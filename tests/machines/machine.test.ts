import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection } from "../../src/main/env/ssh";
import { Machine, type MachineEvents, type Tools } from "../../src/main/machines/machine";
import { Ssh } from "./stand-in";

const root = mkdtempSync(join(tmpdir(), "ade-machine-"));
const archive = join(root, "app.tar.gz");
writeFileSync(archive, "the core");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const connections: Ssh[] = [];
const last = () => connections.at(-1) as Ssh;
let stages: string[] = [];
const hangs = vi.fn<MachineEvents["hangs"]>();
const receive = vi.fn<MachineEvents["receive"]>();
const progressed = vi.fn();
const node = vi.fn<Tools["files"]["node"]>(async () => archive);
const stop = vi.fn();
let hasTold = false;
let refuse: () => void = () => undefined;
const allow = vi.fn(async (_id: string, refused: () => void) => {
  refuse = refused;
  return { vars: {}, stop, hasTold: () => hasTold };
});
const times = { again: [1], good: 60_000, held: 60_000, first: 60_000, beat: 5000, silence: 60_000, awake: 60_000 };
let machine: Machine;

function create(changed: Partial<typeof times> = {}, address = "server", keyFile?: string): void {
  const tools: Tools = {
    connect: (_target, _line, ask) => {
      connections.push(new Ssh(ask !== undefined));
      return last() as unknown as Connection;
    },
    freePort: async () => 40_000,
    keyProblem: async (file) => (file === "gone" ? "There is no such key." : undefined),
    questions: { allow },
    files: { app: archive, node },
    boot: () => ({ build: "a", folder: "b", data: "c", language: "en" }),
  };
  const nothing = () => undefined;
  receive.mockImplementation(nothing);
  // The machine of the test before may still be on its way out.
  const own: string[] = [];
  stages = own;
  const events = { ready: nothing, receive, hangs, progressed, changed: (stage: string) => void own.push(stage) };
  const about = { id: "m", name: "Box", address, login: keyFile ? ("key" as const) : ("auto" as const), keyFile };
  machine = new Machine(about, tools, events, { ...times, ...changed });
}
const reach = (stage: string) => vi.waitUntil(() => machine.stage === stage, { timeout: 3000, interval: 1 });
const connection = (count: number) =>
  vi.waitUntil(() => connections.length === count && last(), { timeout: 3000, interval: 1 });

async function goOnline(): Promise<Ssh> {
  machine.connect();
  const ssh = await connection(1);
  ssh.ready();
  await reach("online");
  return ssh;
}

beforeEach(() => {
  vi.clearAllMocks();
  connections.length = 0;
  hasTold = false;
  create();
});
afterEach(() => machine.disconnect());

describe("the way to a connection", () => {
  it("goes on with the start when the user does not wait for the work in another version", async () => {
    machine.connect();
    const ssh = await connection(1);
    ssh.login();
    ssh.say({ busy: true });
    await reach("busy");
    machine.replace();
    expect([machine.stage, machine.progress]).toEqual(["connecting", { step: "start" }]);
  });

  it("is told step by step, but not for every piece of a download", async () => {
    const told: unknown[] = [];
    progressed.mockImplementation(() => told.push(machine.progress));
    let finish: () => void = () => undefined;
    node.mockImplementationOnce(async (_cpu, loaded) => {
      for (let done = 0; done <= 300; done++) loaded(done, 300);
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return archive;
    });
    machine.connect();
    expect(machine.progress).toEqual({ step: "login" });
    const ssh = await connection(1);
    ssh.login(0, 0);
    await vi.waitUntil(() => machine.progress?.done === 300);
    // One for each percent, and one for none.
    expect(told).toHaveLength(101);
    finish();
    await vi.waitUntil(() => machine.progress?.step === "start");
    ssh.say({ ready: { kept: false, state: {} } });
    await reach("online");
    expect(machine.progress).toBeUndefined();
  });

  it("is over when the user gives up, whatever still arrives", async () => {
    let more: () => void = () => undefined;
    node.mockImplementationOnce((_cpu, loaded) => {
      more = () => loaded(5, 10);
      return new Promise(() => undefined);
    });
    machine.connect();
    (await connection(1)).login(0, 0);
    await reach("installing");
    machine.disconnect();
    await reach("off");
    more();
    expect(machine.progress).toBeUndefined();
  });
});

describe("connecting", () => {
  it("happens once, however often it is asked for", async () => {
    machine.connect();
    machine.connect();
    await connection(1);
    expect(allow).toHaveBeenCalledTimes(1);
    expect(stages).toEqual(["connecting"]);
  });

  it("does not go on when the user has given up at once", async () => {
    machine.connect();
    machine.disconnect();
    await vi.waitUntil(() => stop.mock.calls.length > 0);
    expect(connections).toHaveLength(0);
    expect(stages).toEqual(["connecting", "off"]);
  });

  it("never gives `ssh` an address that is an option", async () => {
    create({}, "-oProxyCommand=calc");
    machine.connect();
    await reach("failed");
    expect(allow).not.toHaveBeenCalled();
  });

  it("says what is wrong with the key instead of trying it", async () => {
    create({}, "server", "gone");
    machine.connect();
    await reach("failed");
    expect(machine.problem).toBe("There is no such key.");
    expect(connections).toHaveLength(0);
  });

  it("is ended at once when a question is refused, before `ssh` sends an empty password", async () => {
    machine.connect();
    const ssh = await connection(1);
    refuse();
    expect(ssh.kill).toHaveBeenCalledTimes(1);
    await reach("off");
    expect(connections).toHaveLength(1);
  });

  it("tells what `ssh` has said if it does not work the first time", async () => {
    machine.connect();
    (await connection(1)).stderr.write("connect to host server port 22: Connection refused");
    last().end(255);
    await reach("failed");
    expect(machine.problem).toContain("Connection refused");
  });

  it("tells that a machine is none with Linux, without signs nobody can read", async () => {
    machine.connect();
    (await connection(1)).stderr.write(Buffer.from([0xa2, 0xad, 0xe3]));
    last().end(1);
    await reach("failed");
    expect(machine.problem).toMatch(/does not answer like one with Linux.*Ubuntu 20\.04\.$/);
  });

  it("tells the reason of the machine when the installation fails there", async () => {
    machine.connect();
    const ssh = await connection(1);
    ssh.stderr.write("bash: warning of a login file\n");
    ssh.login(0);
    await reach("installing");
    ssh.stderr.write("mktemp: Permission denied\n");
    ssh.stdin.destroy(new Error("write EPIPE"));
    ssh.end(1);
    await reach("failed");
    expect(machine.problem).toBe(
      "Equilibrium could not be set up on the server. The user has no right to write into the home folder on the server.\nmktemp: Permission denied",
    );
  });
});

describe("the port for the browser", () => {
  it("is there with the connection, and a page without an answer is no reason for anything", async () => {
    const ssh = await goOnline();
    expect(machine.socks).toBe(40_000);
    ssh.stderr.write("channel 5: open failed: connect failed: Connection refused\r\n");
    expect(machine.noPages).toBeUndefined();
    ssh.stderr.write("the line is broken\n");
    ssh.end(255);
    await reach("waiting");
    expect(machine.problem).toBe("the line is broken");
    expect(machine.socks).toBeUndefined();
  });

  it("tells that the server passes nothing on", async () => {
    const ssh = await goOnline();
    ssh.stderr.write("channel 3: open failed: administratively prohibited: open failed\r\n");
    await vi.waitUntil(() => machine.noPages === "forbidden");
    expect(stages.slice(-2)).toEqual(["online", "online"]);
  });

  it("is missing when another program was faster", async () => {
    machine.connect();
    const ssh = await connection(1);
    ssh.stderr.write("channel_setup_fwd_listener_tcpip: cannot listen to port: 40000\r\n");
    ssh.stderr.write("Could not request local forwarding.\r\n");
    ssh.ready();
    await reach("online");
    expect(machine.noPages).toBe("port");
    expect(machine.socks).toBeUndefined();
  });
});

describe("a connection that breaks", () => {
  it("comes back by itself without asking, whatever the login files have complained about", async () => {
    machine.connect();
    const ssh = await connection(1);
    ssh.stderr.write("bash: /x: Permission denied\n");
    ssh.ready();
    await reach("online");
    ssh.stderr.write("bash: /x: Permission denied (again)\n");
    ssh.end(255);
    (await connection(2)).ready(true);
    await reach("online");
    expect(last().mayAsk).toBe(false);
    expect(stages).toEqual(["connecting", "online", "waiting", "connecting", "online"]);
  });

  it("is tried again also at the start of the app, when nobody has asked for it", async () => {
    machine.rejoin();
    (await connection(1)).end(255);
    const ssh = await connection(2);
    expect(ssh.mayAsk).toBe(false);
    ssh.ready();
    await reach("online");
    machine.rejoin();
    expect(connections).toHaveLength(2);
  });

  it("is not tried again when nobody needs the machine, but what the user has asked for goes on", async () => {
    machine.rejoin();
    const own = await connection(1);
    machine.rest();
    expect(own.kill).toHaveBeenCalled();
    await reach("off");
    machine.connect();
    const ssh = await connection(2);
    ssh.ready();
    await reach("online");
    machine.rest();
    expect(machine.stage).toBe("online");
    ssh.end(255);
    await reach("waiting");
    machine.rest();
    expect(machine.stage).toBe("off");
    machine.connect();
    const asked = await connection(connections.length + 1);
    machine.rest();
    expect(asked.kill).not.toHaveBeenCalled();
  });

  it("is tried again when the machine is needed once more before the end of the one given up", async () => {
    machine.rejoin();
    await connection(1);
    machine.rest();
    machine.rejoin();
    (await connection(2)).ready();
    await reach("online");
    // Not if the user has disconnected it after that.
    machine.disconnect();
    machine.rejoin();
    machine.disconnect();
    await reach("off");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(connections).toHaveLength(2);
  });

  it("is not given up when the user wants to replace or end the core there", async () => {
    machine.rejoin();
    const ssh = await connection(1);
    ssh.login();
    ssh.say({ busy: true });
    await reach("busy");
    machine.replace();
    machine.rest();
    ssh.say({ ready: { kept: false, state: {} } });
    await reach("online");
    ssh.end(255);
    await reach("waiting");
    const ended = machine.quit(3000);
    machine.rest();
    (await connection(2)).ready(true);
    await reach("online");
    last().say({ over: "lost" });
    last().end(0);
    await ended;
  });

  it("is not tried again when the machine refuses the login", async () => {
    (await goOnline()).end(255);
    (await connection(2)).stderr.write("me@server: Permission denied (publickey).");
    last().end(255);
    await reach("failed");
    expect(connections).toHaveLength(2);
  });

  it("says that the password is needed again, but only when it does not work without one", async () => {
    hasTold = true;
    (await goOnline()).end(255);
    // An agent for keys may have kept the phrase.
    (await connection(2)).ready(true);
    await reach("online");
    last().end(255);
    (await connection(3)).stderr.write("me@server: Permission denied (publickey).");
    last().end(255);
    await reach("failed");
    expect(machine.problem).toContain("The password is needed again");
  });

  it("does not take a machine out of reach for a core that ends", async () => {
    (await goOnline()).end(255);
    for (let count = 2; count <= 7; count++) (await connection(count)).end(255);
    const ssh = await connection(8);
    ssh.ready();
    ssh.say({ over: "lost" });
    ssh.end(0);
    await connection(9);
  });

  it("is given up when the core ends again and again", async () => {
    machine.connect();
    for (let count = 1; count <= 5; count++) {
      const ssh = await connection(count);
      ssh.ready();
      ssh.say({ over: "lost" });
      ssh.end(0);
    }
    await reach("failed");
    expect(machine.problem).toContain("keeps ending");
  });

  it("is noticed by its silence, but a long message that is still coming is no silence", async () => {
    create({ beat: 20, silence: 200 });
    const ssh = await goOnline();
    ssh.stdout.write('{"event":"slow","payload":"');
    for (let piece = 0; piece < 10; piece++) {
      await new Promise((done) => setTimeout(done, 50));
      ssh.stdout.write("x");
    }
    expect(machine.stage).toBe("online");
    await reach("waiting");
    expect(ssh.kill).toHaveBeenCalled();
  });

  it("is tried again soon after every connection that was a good one", async () => {
    create({ again: [1, 60_000], good: 100 });
    for (let count = 1; count < 4; count++) {
      const ssh = count === 1 ? await goOnline() : await connection(count);
      if (count > 1) ssh.ready(true);
      await reach("online");
      await new Promise((done) => setTimeout(done, 150));
      ssh.end(255);
    }
    // This one ends at once, and the app takes its time.
    (await connection(4)).end(255);
    await reach("waiting");
    await new Promise((done) => setTimeout(done, 50));
    expect(connections).toHaveLength(4);
  });

  it("is looked at when this computer has slept, and tried again at once if it was waited for", async () => {
    create({ again: [60_000], awake: 100 });
    const ssh = await goOnline();
    machine.wake();
    await vi.waitUntil(() => ssh.heard.includes("getTabStates"));
    ssh.say({ beat: true });
    await new Promise((done) => setTimeout(done, 200));
    expect(machine.stage).toBe("online");
    machine.wake();
    await reach("waiting");
    expect(ssh.kill).toHaveBeenCalled();
    machine.wake();
    (await connection(2)).ready(true);
    await reach("online");
  });

  it("does not wait for ever for the first words of a machine", async () => {
    create({ first: 30 });
    (await goOnline()).end(255);
    const second = await connection(2);
    await connection(3);
    expect(second.kill).toHaveBeenCalled();
  });

  it("is given up, and not the app, when something it says cannot be handled", async () => {
    const ssh = await goOnline();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    receive.mockImplementation(() => {
      throw new RangeError("Maximum call stack size exceeded");
    });
    ssh.say({ event: "state", payload: {} });
    await reach("failed");
    expect(machine.problem).toContain("does not understand");
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it("stays with the other window that has taken the core over", async () => {
    const ssh = await goOnline();
    ssh.say({ over: "taken" });
    ssh.end(0);
    await reach("taken");
    expect(connections).toHaveLength(1);
  });
});

describe("the core on a machine", () => {
  it("answers calls, and there is an answer without a connection too", async () => {
    expect(await machine.call("getState", [])).toEqual({ ok: false, error: "Box is not connected." });
    const ssh = await goOnline();
    const answer = machine.call("getState", []);
    await vi.waitUntil(() => ssh.heard.includes("getState"));
    const { id } = JSON.parse(ssh.heard.split("\n").find((line) => line.includes("getState")) ?? "{}");
    ssh.say({ id, reply: { ok: true, value: 5 } });
    expect(await answer).toEqual({ ok: true, value: 5 });
    const lost = machine.call("getState", []);
    ssh.end(255);
    expect(await lost).toEqual({ ok: false, error: "Box is not connected." });
  });

  it("of another version is replaced by the word of the user, and nothing it tells is believed", async () => {
    machine.connect();
    const ssh = await connection(1);
    ssh.login();
    ssh.say({ event: "state", payload: "old" });
    ssh.say({ event: "problem", payload: "told" });
    ssh.say({ busy: true });
    await reach("busy");
    expect(receive.mock.calls).toEqual([["problem", "told"]]);
    machine.replace();
    await vi.waitUntil(() => ssh.heard.includes('{"decision":"end"}'));
    expect(machine.stage).toBe("connecting");
    ssh.say({ ready: { kept: false, state: {} } });
    await reach("online");
    ssh.say({ event: "state", payload: "new" });
    await vi.waitUntil(() => receive.mock.lastCall?.[1] === "new");
  });

  it("asks the user one question at a time", async () => {
    let decide: (decision: "wait" | "end") => void = () => undefined;
    hangs.mockImplementation(() => new Promise((resolve) => (decide = resolve)));
    const ssh = await goOnline();
    for (let time = 0; time < 5; time++) ssh.say({ hangs: "silent" });
    await vi.waitUntil(() => hangs.mock.calls.length > 0);
    await new Promise((done) => setTimeout(done, 30));
    expect(hangs).toHaveBeenCalledTimes(1);
    // The answer reaches the connection that waits for it by then.
    ssh.end(255);
    const second = await connection(2);
    second.ready(true);
    second.say({ hangs: "silent" });
    await reach("online");
    await new Promise((done) => setTimeout(done, 30));
    expect(hangs).toHaveBeenCalledTimes(1);
    decide("wait");
    await vi.waitUntil(() => second.heard.includes('{"decision":"wait"}'));
  });

  it("has time to end for as long as the user thinks about it", async () => {
    let decide: (decision: "wait" | "end") => void = () => undefined;
    hangs.mockImplementation(() => new Promise((resolve) => (decide = resolve)));
    const ssh = await goOnline();
    const ended = machine.quit(200);
    ssh.say({ hangs: "ending" });
    await new Promise((done) => setTimeout(done, 500));
    decide("end");
    await vi.waitUntil(() => ssh.heard.includes('{"decision":"end"}'));
    await endCore(ssh);
    await ended;
  });

  /** Answers the request to end. */
  async function endCore(ssh: Ssh): Promise<void> {
    await vi.waitUntil(() => ssh.heard.includes('"quit"'));
    const { id } = JSON.parse(ssh.heard.split("\n").find((line) => line.includes('"quit"')) ?? "{}");
    ssh.say({ id, reply: { ok: true } });
  }

  it("is ended also on a machine that is only being connected", async () => {
    machine.connect();
    const ssh = await connection(1);
    const ended = machine.quit(3000);
    ssh.ready(true);
    await endCore(ssh);
    await ended;
  });

  it("is ended also while a core of another version is still at work", async () => {
    machine.connect();
    const ssh = await connection(1);
    ssh.login();
    ssh.say({ busy: true });
    await reach("busy");
    const ended = machine.quit(3000);
    await vi.waitUntil(() => ssh.heard.includes('{"decision":"end"}'));
    ssh.say({ ready: { kept: false, state: {} } });
    await endCore(ssh);
    await ended;
  });

  it("is ended also after the connection has broken", async () => {
    create({ again: [60_000] });
    (await goOnline()).end(255);
    await reach("waiting");
    const ended = machine.quit(3000);
    const ssh = await connection(2);
    ssh.ready(true);
    await endCore(ssh);
    await ended;
  });

  it("counts as not ended if it goes on on a machine that does not let us in any more", async () => {
    create({ again: [60_000] });
    await goOnline();
    machine.disconnect();
    await reach("off");
    const ended = machine.quit(3000);
    (await connection(2)).stderr.write("me@server: Permission denied (publickey).");
    last().end(255);
    await expect(ended).rejects.toThrow("Box is not connected.");
  });

  it("counts as not ended if it was never reached since the start of the app", async () => {
    create({ again: [60_000] });
    machine.rejoin();
    (await connection(1)).end(255);
    await reach("waiting");
    const ended = machine.quit(3000);
    (await connection(2)).end(255);
    await expect(ended).rejects.toThrow("Box is not connected.");
  });

  it("counts as not ended if it does not answer in time, and nothing is to end without a connection", async () => {
    await machine.quit(50);
    await goOnline();
    await expect(machine.quit(50)).rejects.toThrow("Box is not connected.");
  });
});
