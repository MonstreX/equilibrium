import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { build } from "vite";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { linux } from "../../src/main/env/linux";
import { MarkedProcesses } from "../../src/main/env/linux-processes";
import { loginVariables } from "../../src/main/env/login-variables";
import { writeKey } from "../../src/main/link/place";

const login = vi.hoisted(() => ({ shell: "" }));
vi.mock("node:os", async (original) => {
  const os = await original<typeof import("node:os")>();
  return { ...os, userInfo: () => ({ ...os.userInfo(), ...(login.shell ? { shell: login.shell } : {}) }) };
});

/** What only the host of Linux does. It needs `/proc`, so in Windows there is nothing to ask. */
describe.runIf(process.platform === "linux")("Linux", () => {
  const root = mkdtempSync(join(tmpdir(), "ade-linux-"));
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /** Stands for the core: it starts a program for a tab, tells its number and lives until it is killed. */
  const CORE = `
import { spawn } from "node:child_process";
import { MarkedProcesses } from ${JSON.stringify(resolve(import.meta.dirname, "../../src/main/env/linux-processes.ts"))};
const processes = new MarkedProcesses();
await processes.ready();
const env = { ...process.env, ADE_TAB: "a-tab" };
const child = spawn("sh", ["-c", "trap '' HUP TERM; while :; do sleep 0.1; done"], { env, detached: true, stdio: "ignore" });
processes.add("a-tab");
console.log(child.pid);
setInterval(() => {}, 1000);`;

  it("knows the variables of a terminal, and does not wait for a login file that never ends", async () => {
    const home = mkdtempSync(join(root, "home-"));
    vi.stubEnv("HOME", home);
    login.shell = "/bin/bash";
    try {
      writeFileSync(
        join(home, ".bash_profile"),
        "echo hello; export FROM_LOGIN='a b'; trap 'echo \"$BASH_COMMAND\"' DEBUG",
      );
      expect(await loginVariables()).toMatchObject({ FROM_LOGIN: "a b", HOME: home });
      writeFileSync(join(home, ".bash_profile"), `sleep 30; touch ${home}/late`);
      const start = Date.now();
      expect(await loginVariables(300)).toEqual({});
      expect(Date.now() - start).toBeLessThan(5000);
    } finally {
      login.shell = "";
    }
  });

  it("ends the programs of the tabs also if the core is killed, and those that do not want to", async () => {
    const [source, core] = [join(root, "core.ts"), join(root, "core.mjs")];
    writeFileSync(source, CORE);
    const output = { entryFileNames: "core.mjs" };
    await build({
      ...{ configFile: false, logLevel: "silent" },
      build: { ssr: source, outDir: root, emptyOutDir: false, rollupOptions: { output } },
    });
    const parent = spawn(process.execPath, [core], { stdio: ["ignore", "pipe", "inherit"] });
    const pid = await new Promise<number>((done) => {
      parent.stdout.once("data", (text) => done(Number(String(text))));
    });
    expect(await linux.commandLine(pid)).toContain("trap");
    parent.kill("SIGKILL");
    await vi.waitFor(async () => expect(await linux.commandLine(pid)).toBeNull(), 8000);
  }, 20_000);

  it("forgets a tab that has been stopped", async () => {
    const processes = new MarkedProcesses();
    const [stopped, open] = [randomUUID(), randomUUID()];
    processes.add(stopped);
    processes.add(open);
    await processes.stop(stopped);
    const children = [stopped, open].map((tab) =>
      spawn("sleep", ["30"], { env: { ...process.env, ADE_TAB: tab }, stdio: "ignore" }),
    );
    // As at the end of the core.
    processes.dispose();
    await vi.waitFor(() => expect(children[1].signalCode).not.toBeNull(), 5000);
    expect(children[0].signalCode).toBeNull();
    children[0].kill();
  });

  it("gives an agent the profiles of its tab, whatever the login shell is", async () => {
    login.shell = join(root, "other-shell");
    // It understands `-l -i -c <line>`, as zsh and fish do, and begins with a profile of its own.
    const other = '[ "$3" = -c ] && exec sh -c "$4"\necho "other [$1] [$CLAUDE_CONFIG_DIR]"\n';
    writeFileSync(login.shell, `#!/bin/sh\n${other}`, { mode: 0o755 });
    writeFileSync(join(root, "ade.bash"), 'echo "bash with the script"; exit\n');
    writeFileSync(join(root, "claude"), "/home/me/.claude-two");
    const run = async (forAgent: boolean) => {
      const { file, args, cwd } = await linux.launch("linux", root, root, forAgent);
      const env = { ...process.env, ADE_RUN_DIR: root };
      return execFileSync(file, [args].flat(), { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    };
    try {
      expect(await run(true)).toBe("bash with the script\n");
      expect(await run(false)).toMatch(/^The account of the tab.*\nother \[-l\] \[\/home\/me\/\.claude-two\]\n$/);
    } finally {
      login.shell = "";
    }
  });

  it("starts a shell by its name also when it is the login shell", async () => {
    login.shell = "/bin/bash";
    try {
      expect((await linux.shells()).map(({ id }) => id)).not.toContain("bash");
      // A tab or a command from the time before `chsh` has this name.
      expect((await linux.launch("bash", root, root)).args.at(-1)).toMatch(/\/bash$/);
    } finally {
      login.shell = "";
    }
  });

  it("lets nobody else read how to reach the core", () => {
    writeKey(root, { pid: 1, secret: "a".repeat(32) });
    expect(statSync(join(root, "core.json")).mode & 0o777).toBe(0o600);
  });

  it("takes only files that can be started for programs", () => {
    const [first, second] = ["first", "second"].map((name) => join(root, name));
    mkdirSync(join(first, "tool"), { recursive: true });
    mkdirSync(second);
    const file = join(second, "tool");
    writeFileSync(file, "#!/bin/sh\n");
    vi.stubEnv("PATH", [first, second].join(delimiter));
    expect(linux.findProgram("tool")).toBeUndefined();
    chmodSync(file, 0o755);
    expect(linux.findProgram("tool")).toBe(file);
  });
});
