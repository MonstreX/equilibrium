import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Placement, RefusedByUser } from "../../src/main/update/contract";
import { download } from "../../src/main/update/download";
import { PROBLEM } from "../../src/main/update/swap";
import { Updater, type UpdaterParts } from "../../src/main/update/updater";
import { setLanguage } from "../../src/shared/texts";
import { isDue, isNewer, type UpdateState } from "../../src/shared/updates";
import { ReleaseServer } from "./server";

const DAY = 86_400_000;
const PACKAGE = "package.zip";

let server: ReleaseServer;
let data: string;
let placement: Placement & { placed: string[] };
let told: UpdateState[];
let made: Updater[];

const ask: UpdaterParts["ask"] = (url, options) => fetch(url, options);

function updater(parts: Partial<UpdaterParts> = {}): Updater {
  const one = new Updater({
    ...{ version: "0.1.0", data, source: server.source, ask },
    placement: async () => placement,
    tell: (state) => told.push(state),
    ...parts,
  });
  made.push(one);
  return one;
}

beforeEach(async () => {
  setLanguage("en");
  data = mkdtempSync(join(tmpdir(), "ade-update-"));
  server = new ReleaseServer();
  server.files = [{ for: "here", name: PACKAGE, content: Buffer.alloc(300_000, "new build ") }];
  await server.start();
  told = [];
  made = [];
  const placed: string[] = [];
  placement = {
    ...{ takes: "here", placed },
    prepare: async () => undefined,
    place: async (archive) => {
      placed.push(readFileSync(archive, "utf8").slice(0, 9));
    },
    resume: vi.fn(async () => false),
    clear: vi.fn(async () => undefined),
    finish: vi.fn(async () => false),
  };
});
afterEach(async () => {
  for (const one of made) one.stop();
  await server.stop();
  rmSync(data, { recursive: true, force: true, maxRetries: 5 });
});

describe("versions and times", () => {
  it("compares versions by their numbers", () => {
    expect(isNewer("0.10.0", "0.9.9")).toBe(true);
    expect(isNewer("1.0.0", "0.99.99")).toBe(true);
    expect(isNewer("0.1.0", "0.1.0")).toBe(false);
    expect(isNewer("0.1.0", "0.1.1")).toBe(false);
    expect(isNewer("0.2.0-beta", "0.1.0")).toBe(false);
  });

  it("asks again after the time the user has chosen, and never without one", () => {
    expect(isDue("day", 0, DAY - 1)).toBe(false);
    expect(isDue("day", 0, DAY)).toBe(true);
    expect(isDue("week", 0, 7 * DAY - 1)).toBe(false);
    expect(isDue("month", 0, 30 * DAY)).toBe(true);
    expect(isDue("never", 0, 1000 * DAY)).toBe(false);
    // The clock was wrong at the last check.
    expect(isDue("month", 5 * DAY, 4 * DAY)).toBe(true);
  });
});

describe("the search for a newer version", () => {
  it("shows the release with what is new in it, and keeps it for the next start", async () => {
    const one = updater();
    await one.check();
    expect(one.state).toMatchObject({ step: "available", offered: true, problem: null });
    const { release } = one.state;
    expect(release).toMatchObject({ version: "0.2.0", page: `${server.source}/tag/v0.2.0` });
    expect(release?.notes?.sections.map(({ kind }) => kind)).toEqual(["new", "fixed"]);
    expect(release?.file).toMatchObject({
      name: PACKAGE,
      size: 300_000,
      url: `${server.source}/download/v0.2.0/${PACKAGE}`,
    });
    expect(updater().state).toMatchObject({ step: "available", offered: true, release });
    // The version has been put in place in another way.
    expect(updater({ version: "0.2.0" }).state).toMatchObject({ step: "idle", release: null, updated: false });
  });

  it("finds nothing in the same or an older release, and before the first one", async () => {
    for (const version of ["0.1.0", "0.0.9"]) {
      server.version = version;
      const one = updater();
      await one.check();
      expect(one.state).toMatchObject({ step: "current", release: null, offered: false, problem: null });
    }
    server.answers.set("/latest", (response) => response.writeHead(404).end("{}"));
    const one = updater();
    await one.check();
    expect(one.state).toMatchObject({ step: "current", problem: null });
  });

  it("offers only the page if it does not understand the description, or if there is no file for this copy", async () => {
    const pageOnly = { version: "0.2.0", file: null };
    server.files = [{ for: "elsewhere", name: "other.zip", content: Buffer.from("x") }];
    const one = updater();
    await one.check();
    expect(one.state.release).toMatchObject({ ...pageOnly, notes: { date: "2027-01-15" } });
    // A later version may write it in another way.
    const other = JSON.stringify({ ...server.published(), sections: "elsewhere" });
    server.answers.set("/latest", (response) => response.end(other));
    await one.check();
    expect(one.state.release).toMatchObject({ ...pageOnly, notes: null, page: `${server.source}/tag/v0.2.0` });
    await one.load();
    expect(one.state.step).toBe("available");
  });

  it("says so if the description is torn, and finds nothing if there is none", async () => {
    server.answers.set("/latest", (response) => response.end("torn {"));
    const one = updater();
    await one.check();
    expect(one.state.problem).toContain("could not be understood");
    server.answers.clear();
    server.notes = null;
    await one.check();
    expect(one.state).toMatchObject({ step: "current", release: null, problem: null });
  });

  it("does not take a name that leads out of its folder", async () => {
    server.files = [{ for: "here", name: "../../evil.zip", content: Buffer.from("x") }];
    const one = updater();
    await one.check();
    expect(one.state.release).toMatchObject({ notes: null, file: null });
  });

  it("tells of a failure only if the user has asked", async () => {
    server.answers.set("/latest", (response) => response.writeHead(403).end("{}"));
    const one = updater();
    await one.check(false);
    expect(one.state).toMatchObject({ step: "idle", problem: null, checkedAt: 0 });
    await one.check();
    expect(one.state.problem).toContain("403");
    await server.stop();
    await one.check(false);
    expect(one.state.problem).toBeNull();
    await one.check();
    expect(one.state.problem).toContain("Could not reach the server");
    await server.start();
  });

  it("tells of it also if the user has asked while the app was asking by itself", async () => {
    server.answers.set("/latest", (response) => void setTimeout(() => response.writeHead(500).end(), 100));
    const one = updater();
    const silent = one.check(false);
    await one.check();
    await silent;
    expect(one.state.problem).toContain("500");
  });

  it("asks by itself when it is time, and only looks", async () => {
    const times = { first: 5, again: 20 };
    const checks = () => server.asked.filter((path) => path === "/latest").length;
    const never = updater({ times });
    never.follow("never");
    await new Promise((done) => setTimeout(done, 80));
    expect(checks()).toBe(0);
    const weekly = updater({ times });
    weekly.follow("week");
    await vi.waitFor(() => expect(weekly.state.step).toBe("available"));
    // The answer is there, so the next hours ask nobody.
    await new Promise((done) => setTimeout(done, 80));
    expect(checks()).toBe(1);
    expect(server.asked).not.toContain(`/files/${PACKAGE}`);
  });

  it("does not offer a postponed version until the next check", async () => {
    const one = updater();
    await one.check();
    one.postpone();
    expect(one.state).toMatchObject({ step: "available", offered: false });
    const next = updater();
    expect(next.state).toMatchObject({ step: "available", offered: false, release: { version: "0.2.0" } });
    await next.check(false);
    expect(next.state.offered).toBe(true);
  });
});

describe("the download", () => {
  const left = () => readdirSync(data).filter((name) => name !== "updates.json");

  it("tells how far it is, gives the whole file on and is ready for the restart", async () => {
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state).toMatchObject({ step: "ready", problem: null });
    expect(placement.placed).toEqual(["new build"]);
    const parts = told.filter(({ step }) => step === "loading").map(({ loaded }) => loaded);
    expect(parts[0]).toBe(0);
    expect(parts.at(-1)).toBe(1);
    expect(parts).toEqual([...parts].sort((first, second) => first - second));
    expect(left()).toEqual([]);
    expect(await one.finish(true)).toBe(false);
    expect(placement.finish).toHaveBeenCalledWith(true);
    // The first start of the new version, and the one after it.
    expect(updater({ version: "0.2.0" }).state).toMatchObject({ step: "idle", updated: true });
    expect(updater({ version: "0.2.0" }).state.updated).toBe(false);
  });

  const wrong: [string, () => void][] = [
    ["a torn one", () => torn((response, half) => response.end(half))],
    ["a longer one", () => torn((response, half) => response.end(Buffer.concat([half, half, half])))],
    ["one of the right size with another content", () => torn((response) => response.end(Buffer.alloc(300_000, "x")))],
  ];
  const torn = (answer: (response: Parameters<Parameters<typeof server.answers.set>[1]>[0], half: Buffer) => void) =>
    server.answers.set(`/files/${PACKAGE}`, (response) => answer(response, server.files[0].content.subarray(150_000)));

  it.each(wrong)("refuses %s", async (_name, spoil) => {
    spoil();
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state).toMatchObject({ step: "available" });
    expect(one.state.problem).toContain("damaged");
    expect([placement.placed, left()]).toEqual([[], []]);
    expect(placement.clear).toHaveBeenCalled();
    expect(await one.finish(true)).toBe(true);
    // The next attempt may work.
    server.answers.clear();
    await one.load();
    expect(one.state.step).toBe("ready");
  });

  it("ends at once when the connection breaks, and when the server falls silent", async () => {
    server.answers.set(`/files/${PACKAGE}`, (response) => {
      response.writeHead(200, { "content-length": "300000" });
      response.write(Buffer.alloc(1000), () => response.destroy());
    });
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state).toMatchObject({ step: "available" });
    expect(one.state.problem).toContain("Could not reach the server");
    server.answers.set(`/files/${PACKAGE}`, (response) => void response.writeHead(200).write("x"));
    const file = one.state.release?.file;
    if (!file) throw new Error("No file");
    const watched = { signal: new AbortController().signal, progress: () => undefined };
    await expect(download(ask, file, join(data, "x"), watched, 50)).rejects.toThrow("stopped answering");
    expect(left()).toEqual([]);
  });

  it("tells the first reason also if the rest of the download cannot be removed", async () => {
    server.answers.set(`/files/${PACKAGE}`, (response) => {
      // Something else takes the place of the file that is being written, where the system allows it.
      rmSync(join(data, `${PACKAGE}.part`), { force: true, maxRetries: 5 });
      mkdirSync(join(data, `${PACKAGE}.part`), { recursive: true });
      response.writeHead(503).end();
    });
    const complaints = vi.spyOn(console, "error").mockReturnValue();
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state.problem).toContain("refused the request (503)");
    expect(complaints).toHaveBeenCalled();
    complaints.mockRestore();
  });

  it("tells in words that the server is not there or refuses the file", async () => {
    server.answers.set(`/files/${PACKAGE}`, (response) => response.writeHead(503).end());
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state.problem).toContain("refused the request (503)");
    await server.stop();
    await one.load();
    expect(one.state.problem).toContain("Could not reach the server");
    await server.start();
  });

  it("does not fail because the file it has used cannot be removed", async () => {
    placement.place = async (archive) => {
      rmSync(archive);
      mkdirSync(archive);
    };
    const complaints = vi.spyOn(console, "error").mockReturnValue();
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state).toMatchObject({ step: "ready", problem: null });
    expect(complaints).toHaveBeenCalled();
    complaints.mockRestore();
  });

  it("is given up by the user without a word of failure", async () => {
    server.answers.set(`/files/${PACKAGE}`, (response) => void response.writeHead(200).write(Buffer.alloc(100_000)));
    const one = updater();
    await one.check();
    const loading = one.load();
    await vi.waitFor(() => expect(one.state.loaded).toBeGreaterThan(0));
    // A second press changes nothing.
    await one.load();
    one.cancel();
    await loading;
    expect(one.state).toMatchObject({ step: "available", problem: null });
    expect(left()).toEqual([]);
  });

  it("does not begin if the new version could not be put in place", async () => {
    placement.prepare = async () => {
      throw Object.assign(new Error("EPERM: operation not permitted"), { code: "EPERM" });
    };
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state.problem).toContain("may not change its own folder");
    expect(server.asked).not.toContain(`/files/${PACKAGE}`);
  });

  it("takes nothing over an open connection from another server", async () => {
    await updater().check();
    // What was found is kept for the next start.
    const kept = join(data, "updates.json");
    const text = readFileSync(kept, "utf8");
    expect(text).toContain(`${server.source}/download/v0.2.0/`);
    writeFileSync(kept, text.replace(`${server.source}/download/v0.2.0/`, "http://elsewhere.test/"));
    const one = updater();
    await one.load();
    expect(one.state.problem).toContain("not a protected one");
  });

  it("does not take the closed question for the password as a failure", async () => {
    placement.place = async () => {
      throw new RefusedByUser();
    };
    const one = updater();
    await one.check();
    await one.load();
    expect(one.state).toMatchObject({ step: "available", problem: null });
  });

  it("refuses the file of a copy that was installed in another way", async () => {
    await updater().check();
    placement.takes = "elsewhere";
    const one = updater();
    await one.load();
    expect(one.state.problem).toContain("installed in another way");
  });
});

describe("the start after an update", () => {
  /** The run before has got a version ready and has ended. */
  async function endBefore(how: { finish: boolean }): Promise<void> {
    const before = updater();
    await before.check();
    await before.load();
    expect(before.state.step).toBe("ready");
    if (how.finish) await before.finish(true);
    else before.stop();
  }
  const leave = (failure: object) => writeFileSync(join(data, PROBLEM), JSON.stringify(failure));

  it("tells once why the new version is not there, and offers it again", async () => {
    await endBefore({ finish: true });
    leave({ obstacle: "held", message: "x" });
    const one = updater();
    expect(await one.lastUpdate).toContain("another program uses the folder");
    expect(one.state).toMatchObject({ step: "available", updated: false });
    expect(placement.clear).toHaveBeenCalled();
    expect(await updater().lastUpdate).toBe("");
  });

  it("says it also if nobody has left a reason", async () => {
    await endBefore({ finish: true });
    expect(await updater().lastUpdate).toContain("was not put in place");
  });

  it("says nothing if a still newer version was put in place by hand", async () => {
    await endBefore({ finish: true });
    leave({ obstacle: "held", message: "x" });
    const one = updater({ version: "0.3.0" });
    expect(await one.lastUpdate).toBe("");
    expect(placement.clear).toHaveBeenCalled();
    expect(one.state).toMatchObject({ step: "idle", release: null });
  });

  it("says it if the program that puts it in place could not be started, and the app comes back itself", async () => {
    placement.finish = async () => {
      throw new Error("spawn EPERM");
    };
    const before = updater();
    await before.check();
    await before.load();
    expect(await before.finish(true)).toBe(true);
    expect(await updater().lastUpdate).toMatch(/could not be started.*spawn EPERM/);
  });

  it("goes on with a version that was ready when the computer was switched off", async () => {
    await endBefore({ finish: false });
    placement.resume = vi.fn(async () => true);
    const one = updater();
    // Nothing has gone wrong.
    expect(await one.lastUpdate).toBe("");
    expect(one.state).toMatchObject({ step: "ready", release: { version: "0.2.0" } });
    expect(placement.resume).toHaveBeenCalledWith("0.2.0");
    expect(placement.clear).not.toHaveBeenCalled();
    expect(await one.finish(false)).toBe(false);
    expect(updater({ version: "0.2.0" }).state.updated).toBe(true);
  });

  it("goes on with it, and says so, if the user was faster than the exchange", async () => {
    await endBefore({ finish: true });
    placement.resume = async () => true;
    const one = updater();
    expect(await one.lastUpdate).toContain("not in its place yet");
    expect(one.state.step).toBe("ready");
  });

  it("removes what a download has left that was cut off with the app", async () => {
    server.answers.set(`/files/${PACKAGE}`, (response) => void response.writeHead(200).write("x"));
    placement.clear = async () => {
      throw new Error("The app is gone");
    };
    const complaints = vi.spyOn(console, "error").mockReturnValue();
    const before = updater();
    await before.check();
    const loading = before.load();
    await vi.waitFor(() => expect(before.state.step).toBe("loading"));
    before.stop();
    await loading;
    complaints.mockRestore();
    placement.clear = vi.fn(async () => undefined);
    expect(await updater().lastUpdate).toBe("");
    expect(placement.clear).toHaveBeenCalledOnce();
    await updater().lastUpdate;
    expect(placement.clear).toHaveBeenCalledOnce();
  });

  it.runIf(process.platform === "win32")(
    "removes the helper as soon as it has ended, and does not wait for that",
    async () => {
      const folder = join(data, "helper-1");
      mkdirSync(folder);
      copyFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "PING.EXE"), join(folder, "program.exe"));
      const helper = spawn(join(folder, "program.exe"), ["-n", "60", "127.0.0.1"], {
        stdio: "ignore",
        windowsHide: true,
      });
      await once(helper, "spawn");
      await updater().lastUpdate;
      expect(existsSync(join(folder, "program.exe"))).toBe(true);
      helper.kill();
      await vi.waitFor(() => expect(existsSync(folder)).toBe(false), { timeout: 4000, interval: 50 });
    },
  );

  it("removes what the update has left, and understands a damaged file as none", async () => {
    mkdirSync(join(data, "helper-1"));
    writeFileSync(join(data, "helper-1", "program"), "x");
    writeFileSync(join(data, "updates.json"), "torn {");
    writeFileSync(join(data, "helper.log"), "kept");
    const one = updater();
    expect(one.state).toMatchObject({ step: "idle", release: null, checkedAt: 0 });
    await one.lastUpdate;
    expect(readdirSync(data).sort()).toEqual(["helper.log", "updates.json"]);
  });
});
