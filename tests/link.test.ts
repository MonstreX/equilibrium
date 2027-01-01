import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { Background, type BackgroundEvents, TakenError } from "../src/main/background";
import type { Reply } from "../src/main/ipc/dispatch";
import { Link } from "../src/main/link/client";
import { Idle } from "../src/main/link/idle";
import { buildOf, pipeOf, readKey, writeKey } from "../src/main/link/place";
import { type Control, Server } from "../src/main/link/server";
import { STATE_FORMAT } from "../src/main/state-format";
import type { AppState } from "../src/shared/types";

let dir: string;
let server: Server;
const receive = vi.fn();
const page = vi.fn(async (_method: string, args: unknown[]): Promise<Reply> => ({ ok: true, value: args }));
const joined = vi.fn();
const left = vi.fn();
const state = { projects: [], open: true } as unknown as AppState;
const control = {
  state: () => state,
  setWindow: vi.fn(),
  followMachine: vi.fn(),
  leaveMachine: vi.fn(),
  windowLost: vi.fn(),
  mayEnd: vi.fn(),
  ending: vi.fn(),
  placeOnDisk: vi.fn(async () => ""),
  browserDone: vi.fn(),
  pageAt: vi.fn(),
  pageOpens: vi.fn(),
  quit: vi.fn(async () => {
    setImmediate(() => void server.close());
  }),
} satisfies Control;

async function open(): Promise<Link> {
  const key = await readKey(dir);
  const link = await Link.open(pipeOf(dir), key?.secret ?? "", receive);
  if (!link) throw new Error("No link");
  return link;
}

beforeEach(async () => {
  vi.clearAllMocks();
  dir = realpathSync(mkdtempSync(join(tmpdir(), "ade-link-")));
  server = new Server(dir, "build 1");
  await server.listen();
});
afterEach(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("the pipe between the app and its core", () => {
  const publish = () => server.publish({ page, control, joined, left });

  it("passes calls, answers and events, also long ones", async () => {
    publish();
    const link = await open();
    expect(link.build).toBe("build 1");
    const long = "ж\n".repeat(300_000);
    expect(await link.call("say", [long, null, undefined])).toEqual({ ok: true, value: [long, null] });
    expect(await link.ask("state")).toEqual(state);
    server.emit("termReset", { tabId: long });
    await vi.waitFor(() => expect(receive).toHaveBeenCalledWith("termReset", { tabId: long }));
  });

  it("answers nobody who does not know the secret", async () => {
    publish();
    expect(await Link.open(pipeOf(dir), "f".repeat(64), receive)).toBeNull();
    const stranger = (text: string) =>
      new Promise<string>((resolve) => {
        let heard = "";
        const socket: Socket = connect(pipeOf(dir), () => socket.write(text));
        socket.on("data", (data) => (heard += data));
        socket.on("error", () => undefined);
        socket.on("close", () => resolve(heard));
      });
    const call = JSON.stringify({ id: 1, to: "core", method: "state", args: [] });
    expect(await stranger(`${call}\n`)).toBe("");
    expect(await stranger("not json\n")).toBe("");
    expect(await stranger("x".repeat(20_000))).toBe("");
    // The proof of the core sent back is not the proof of an app.
    const heard = await stranger(
      `${JSON.stringify({ nonce: "a".repeat(64) })}\n{"proof":"${"0".repeat(64)}"}\n${call}\n`,
    );
    expect(Object.keys(JSON.parse(heard))).toEqual(["proof", "nonce", "build", "ending"]);
    expect(joined).not.toHaveBeenCalled();
  });

  it("lets an app wait until the core is ready, and allows only one core for a folder", async () => {
    const early = open();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(joined).not.toHaveBeenCalled();
    publish();
    expect((await early).ending).toBe(false);
    await vi.waitFor(() => expect(joined).toHaveBeenCalledTimes(1));
    await expect(new Server(dir, "x").listen()).rejects.toThrow("EADDRINUSE");
  });

  it("keeps messages for the user until there is an app", async () => {
    server.emit("problem", { message: "early" });
    server.emit("termReset", { tabId: "nobody needs it" });
    publish();
    const link = await open();
    await vi.waitFor(() => expect(receive.mock.calls).toEqual([["problem", { message: "early" }]]));
    expect(joined).toHaveBeenCalledTimes(1);
    // A new app takes the place of the one before, whose end is no news then.
    await open();
    await link.closed;
    expect(left).not.toHaveBeenCalled();
  });

  it("answers the open calls when the other side is gone", async () => {
    publish();
    const link = await open();
    page.mockImplementationOnce(() => new Promise(() => undefined));
    const call = link.call("slow", []);
    await vi.waitFor(() => expect(page).toHaveBeenCalled());
    await server.close();
    expect((await call).ok).toBe(false);
    expect((await link.call("later", [])).ok).toBe(false);
    expect(await readKey(dir)).toBeNull();
  });

  it("takes the place of an old key that another program is reading", async () => {
    const hold = `const file = require("node:fs").openSync(${JSON.stringify(join(dir, "core.json"))}, "r");
      console.log("up"); setTimeout(() => process.exit(), 500)`;
    const reader = spawn(process.execPath, ["-e", hold]);
    await once(reader.stdout, "data");
    const secret = "1".repeat(64);
    writeKey(dir, { pid: 1, secret });
    expect(await readKey(dir)).toEqual({ pid: 1, secret });
  });

  it("waits for a key that another program holds, and does not say that there is no core", async () => {
    const file = join(dir, "core.json");
    const hold = `$held = [IO.File]::Open('${file}', 'Open', 'Read', 'None'); 'up'; Start-Sleep -Milliseconds 700`;
    const holder = spawn("powershell.exe", ["-NoProfile", "-Command", hold]);
    await once(holder.stdout, "data");
    expect((await readKey(dir))?.pid).toBe(process.pid);
    rmSync(file);
    expect(await readKey(dir)).toBeNull();
    mkdirSync(file);
    await expect(readKey(dir)).rejects.toThrow("EISDIR");
    rmSync(file, { recursive: true });
  }, 20_000);

  it("comes to its end also if its key cannot be removed, and does not begin if it cannot be written", async () => {
    const key = join(dir, "core.json");
    rmSync(key);
    // Nothing can delete or replace a folder in the way it does a file.
    mkdirSync(key);
    await server.close();
    await expect(new Server(dir, "x").listen()).rejects.toThrow(/EPERM|EISDIR|EEXIST/);
    rmSync(key, { recursive: true });
    server = new Server(dir, "x");
    await server.listen();
    expect(await readKey(dir)).not.toBeNull();
  }, 15_000);

  it("tells the failure of a request of the app", async () => {
    publish();
    const link = await open();
    control.setWindow.mockImplementationOnce(() => {
      throw new Error("no window");
    });
    await expect(link.ask("setWindow", { width: 1, height: 1, maximized: false })).rejects.toThrow("no window");
  });
});

describe("Background", () => {
  const events: BackgroundEvents & { hangs: Mock<BackgroundEvents["hangs"]> } = {
    receive,
    lost: vi.fn(),
    hangs: vi.fn<BackgroundEvents["hangs"]>(),
  };
  const strangers: ChildProcess[] = [];
  afterEach(() => {
    for (const child of strangers.splice(0)) child.kill();
    events.busy = undefined;
  });

  /** `code` stands in for the built core. */
  function background(code: string): Background {
    const script = join(dir, "core.mjs");
    writeFileSync(script, code);
    const scripts = join(dir, "scripts");
    mkdirSync(scripts, { recursive: true });
    return new Background({ dataDir: dir, script, scripts }, events, { answer: 500, end: 100, look: 20 });
  }
  /** Another process that takes connections at the pipe and never answers. One that is `stuck` does nothing at all. */
  async function silentCore(argument: string, stuck = false): Promise<ChildProcess> {
    await server.close();
    const code = `require("node:net").createServer(() => {}).listen(${JSON.stringify(pipeOf(dir))}, () => console.log("up"))`;
    const stop = "setTimeout(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0), 100)";
    const child = spawn(process.execPath, ["-e", stuck ? `${code}; ${stop}` : code, argument]);
    strangers.push(child);
    await once(child.stdout, "data");
    writeKey(dir, { pid: child.pid ?? 0, secret: "0".repeat(64) });
    return child;
  }

  it("ends a core of another build in the ordinary way before it starts its own", async () => {
    server.publish({ page, control, joined, left });
    await expect(background("process.exit(3)").start()).rejects.toThrow(/did not start: code 3.*core\.log/);
    expect(control.quit).toHaveBeenCalledTimes(1);
  });

  describe("with work in a core of another build", () => {
    let decide: () => void = () => undefined;
    const busy = vi.fn(() => new Promise<void>((resolve) => (decide = resolve)));
    const tabsAre = (...states: string[]) =>
      page.mockResolvedValue({ ok: true, value: Object.fromEntries(states.map((one, index) => [index, one])) });
    beforeEach(() => {
      events.busy = busy;
      server.publish({ page, control, joined, left });
    });
    afterEach(() => page.mockImplementation(async (_method, args) => ({ ok: true, value: args })));

    it("waits until it has finished", async () => {
      tabsAre("idle", "working");
      const started = expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
      await vi.waitFor(() => expect(page.mock.calls.length).toBeGreaterThan(3));
      expect(page).toHaveBeenCalledWith("getTabStates", []);
      expect(control.quit).not.toHaveBeenCalled();
      tabsAre("idle", "exited");
      await started;
      expect(busy).toHaveBeenCalledTimes(1);
      expect(control.quit).toHaveBeenCalledTimes(1);
    });

    it("ends it by the word of the user, and asks nobody if there is none", async () => {
      tabsAre("attention");
      const started = expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
      await vi.waitFor(() => expect(busy).toHaveBeenCalledTimes(1));
      expect(control.quit).not.toHaveBeenCalled();
      decide();
      await started;
      expect(control.quit).toHaveBeenCalledTimes(1);
      server = new Server(dir, "build 1");
      await server.listen();
      server.publish({ page, control, joined, left });
      tabsAre("idle");
      await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
      expect(busy).toHaveBeenCalledTimes(1);
    });

    it("leaves it to another app that has taken it meanwhile", async () => {
      tabsAre("working");
      const started = expect(background("process.exit(3)").start()).rejects.toThrow(TakenError);
      await vi.waitFor(() => expect(busy).toHaveBeenCalledTimes(1));
      await open();
      await started;
      expect(control.quit).not.toHaveBeenCalled();
      expect(await readKey(dir)).not.toBeNull();
    });
  });

  it("neither ends nor follows a core of a newer version, whose state it would spoil", async () => {
    server.publish({ page, control, joined, left });
    const file = join(dir, "state.json");
    writeFileSync(file, JSON.stringify({ format: STATE_FORMAT + 1 }));
    await expect(background("process.exit(3)").start()).rejects.toThrow("newer version");
    expect(control.quit).not.toHaveBeenCalled();
    await server.close();
    await expect(background("process.exit(3)").start()).rejects.toThrow("newer version");
    writeFileSync(file, JSON.stringify({ format: STATE_FORMAT }));
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
  });

  it("waits for a core that is coming to its end, and does not take it for one that has gone on", async () => {
    const made = background("process.exit(3)");
    await server.close();
    server = new Server(dir, await buildOf(join(dir, "core.mjs"), join(dir, "scripts")));
    await server.listen();
    server.publish({ page, control, joined, left });
    expect(await made.start()).toEqual({ state, kept: true });
    server.announceEnd();
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
    expect(control.quit).toHaveBeenCalledTimes(1);
  });

  /** `server` plays the core that the app has just launched; the process itself only stands there. */
  async function launchInto(build?: string): Promise<void> {
    await vi.waitFor(() => expect(existsSync(join(dir, "core.log"))).toBe(true));
    server = new Server(dir, build ?? (await buildOf(join(dir, "core.mjs"), join(dir, "scripts"))));
    await server.listen();
    server.publish({ page, control, joined, left });
  }

  it("ends a core that was only being started when the app came to its end", async () => {
    await server.close();
    const made = background("setTimeout(() => {}, 10_000)");
    const started = made.start();
    const over = made.quit();
    await launchInto();
    expect((await started).kept).toBe(false);
    await over;
    expect(control.quit).toHaveBeenCalledTimes(1);
    expect(events.lost).not.toHaveBeenCalled();
    await expect(made.start()).rejects.toThrow("is closing");
  });

  it("does not work with another core that has come in between", async () => {
    await server.close();
    const started = background("setTimeout(() => {}, 3000)").start();
    const failed = expect(started).rejects.toThrow("Another Equilibrium background process");
    await launchInto("another build");
    await failed;
  });

  it("leaves no key of a core that has failed, but that of one that still hangs", async () => {
    await server.close();
    writeKey(dir, { pid: 1, secret: "0".repeat(64) });
    await background("").quit();
    expect(await readKey(dir)).toBeNull();
    const child = await silentCore(dir);
    await background("").quit();
    expect((await readKey(dir))?.pid).toBe(child.pid);
  });

  it("keeps the key of a core that does nothing at all any more, and does not wait long for it", async () => {
    const child = await silentCore(dir, true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const begin = Date.now();
    await background("").quit();
    expect(Date.now() - begin).toBeLessThan(3000);
    expect((await readKey(dir))?.pid).toBe(child.pid);
  });

  it("leaves no key of a core that is only just coming to its end", async () => {
    const child = await silentCore(dir);
    const over = background("").quit();
    setTimeout(() => child.kill(), 200);
    await over;
    expect(await readKey(dir)).toBeNull();
  });

  it("starts also if the log cannot be moved or opened", async () => {
    await server.close();
    const log = join(dir, "core.log");
    writeFileSync(log, "x".repeat(1_000_001));
    mkdirSync(join(dir, "core.log.old", "in the way"), { recursive: true });
    await expect(background("console.log('up'); process.exit(3)").start()).rejects.toThrow("code 3");
    expect(readFileSync(log, "utf8")).toMatch(/xup\s*$/);
    rmSync(log);
    mkdirSync(log);
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
  });

  it("asks about a silent core, waits if told so, and ends exactly this process", async () => {
    const child = await silentCore(dir);
    const gone = once(child, "exit");
    events.hangs.mockResolvedValueOnce("wait").mockResolvedValueOnce("end");
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
    expect(events.hangs.mock.calls).toEqual([["silent"], ["silent"]]);
    await gone;
  }, 20_000);

  it("finds the process also if the folder was written with other capitals", async () => {
    const child = await silentCore(dir.toUpperCase());
    const gone = once(child, "exit");
    events.hangs.mockResolvedValueOnce("end");
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
    await gone;
  }, 20_000);

  it("says that the core could not be ended, and keeps its key for the next attempt", async () => {
    const child = await silentCore(dir);
    events.hangs.mockResolvedValueOnce("end");
    // Without PowerShell nobody can tell which program it is.
    vi.stubEnv(Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH", dir);
    try {
      await expect(background("process.exit(3)").start()).rejects.toThrow(
        new RegExp(`Could not end.*${child.pid}.*Could not check`),
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(child.exitCode ?? child.signalCode).toBeNull();
    expect((await readKey(dir))?.pid).toBe(child.pid);
  }, 20_000);

  it("starts a new core also if the one before could not save, and tells the user", async () => {
    server.publish({ page, control, joined, left });
    control.quit.mockImplementationOnce(async () => {
      setImmediate(() => void server.close());
      throw new Error("the disk is full");
    });
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
    expect(receive).toHaveBeenCalledWith("problem", { message: expect.stringContaining("the disk is full") });
  });

  it("does not end another program whose number was once that of a core", async () => {
    const child = await silentCore("something else");
    events.hangs.mockResolvedValueOnce("end");
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
    expect(child.exitCode).toBeNull();
    expect(child.signalCode).toBeNull();
  }, 20_000);

  it("asks again and again about a core that does not come to its end", async () => {
    server.publish({ page, control, joined, left });
    control.quit.mockImplementationOnce(() => new Promise(() => undefined));
    events.hangs.mockResolvedValueOnce("wait").mockResolvedValueOnce("end");
    await expect(background("process.exit(3)").start()).rejects.toThrow("code 3");
    expect(events.hangs.mock.calls).toEqual([["ending"], ["ending"]]);
  });

  it("passes on what has gone wrong at the end", async () => {
    await server.close();
    const made = background("setTimeout(() => {}, 10_000)");
    const started = made.start();
    await launchInto();
    await started;
    control.quit.mockImplementationOnce(async () => {
      setImmediate(() => void server.close());
      throw new Error("the disk is full");
    });
    await expect(made.quit()).rejects.toThrow("the disk is full");
  });
});

describe("buildOf", () => {
  it("changes with the core and with the scripts for the shells", async () => {
    const script = join(dir, "core.js");
    const scripts = join(dir, "shell");
    mkdirSync(join(scripts, "cmd"), { recursive: true });
    writeFileSync(script, "1");
    writeFileSync(join(scripts, "cmd", "claude.cmd"), "1");
    const first = await buildOf(script, scripts);
    expect(await buildOf(script, scripts)).toBe(first);
    writeFileSync(join(scripts, "cmd", "claude.cmd"), "2");
    const second = await buildOf(script, scripts);
    writeFileSync(script, "2");
    const third = await buildOf(script, scripts);
    writeFileSync(join(dir, "text-worker.js"), "1");
    expect(new Set([first, second, third, await buildOf(script, scripts)]).size).toBe(4);
  });

  it("changes with the libraries the core loads", async () => {
    const script = join(dir, "core.js");
    writeFileSync(script, "1");
    mkdirSync(join(dir, "shell"));
    const before = await buildOf(script, join(dir, "shell"));
    mkdirSync(join(dir, "node_modules", "node-pty"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "node-pty", "package.json"), '{"version":"9"}');
    expect(await buildOf(script, join(dir, "shell"))).not.toBe(before);
  });
});

describe("Idle", () => {
  afterEach(() => vi.useRealTimers());

  it("ends the core half an hour after the last work, and only without an app", () => {
    vi.useFakeTimers();
    const works = vi.fn(() => true);
    const end = vi.fn();
    const idle = new Idle(works, end);
    const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000);
    idle.begin();
    minutes(120);
    works.mockReturnValue(false);
    minutes(29);
    expect(end).not.toHaveBeenCalled();
    idle.stop();
    minutes(60);
    expect(end).not.toHaveBeenCalled();
    idle.begin();
    minutes(31);
    expect(end).toHaveBeenCalledTimes(1);
  });
});
