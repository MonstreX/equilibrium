import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { host } from "../../src/main/env/host";
import { GitWriter, type Write } from "../../src/main/git/write";
import { inLinux, isLinux, LINUX, until } from "./harness";
import { onServer, SshStand, whyNoStand } from "./ssh-stand";

/** The module that writes with git, without the app around it: against a real server, and inside of WSL. */
const jobs = host.tabProcesses(join(import.meta.dirname, "../../resources/shell"));
const writer = new GitWriter(jobs);
const forward = (path: string) => path.replaceAll("\\", "/");

beforeAll(() => {
  // Neither the settings of the user nor the program that keeps their logins take part.
  vi.stubEnv("GIT_CONFIG_GLOBAL", isLinux ? "/dev/null" : "NUL");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
});
afterAll(() => {
  jobs.dispose();
  vi.unstubAllEnvs();
});

const reason = whyNoStand();

describe.skipIf(reason)("git with a server over SSH", async () => {
  const stand = reason ? undefined : await SshStand.start();
  if (!stand) return;
  const repo = mkdtempSync(join(tmpdir(), "ade-git-ssh-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" }).toString().trim();
  const write = (...all: Parameters<Write>) => writer.run(host.env, repo, (one) => one(...all));
  const push = () => write(["push", "origin", "HEAD:refs/heads/main"], { canStop: true });

  beforeAll(() => {
    onServer(`git init -q --bare -b main ${stand.home}/all.git`);
    git("init", "-q", "-b", "main");
    for (const [name, value] of [
      ["user.name", "Test"],
      ["user.email", "t@test"],
      ["core.sshCommand", `ssh -F "${forward(stand.config)}"`],
    ])
      git("config", name, value);
    git("commit", "-q", "--allow-empty", "-m", "first");
    git("remote", "add", "origin", `ssh://${SshStand.NAME}${stand.home}/all.git`);
  });
  afterAll(() => {
    stand.end();
    rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("does not wait for a word about a server it does not know", async () => {
    await expect(push()).rejects.toThrow(/Log in once[\s\S]*Host key verification failed/);
  });

  it("does not wait for the phrase of a key", async () => {
    git("config", "core.sshCommand", `ssh -F "${forward(stand.config)}" -o StrictHostKeyChecking=accept-new`);
    const locked = stand.newKey("locked", "a phrase");
    stand.allow(locked);
    stand.writeConfig(locked);
    await expect(push()).rejects.toThrow(/Log in once[\s\S]*Permission denied/);
  });

  it("sends with a key that needs no phrase", async () => {
    stand.writeConfig();
    await push();
    expect(onServer(`git -C ${stand.home}/all.git log -1 --format=%s main`)).toBe("first");
  });

  it("stops what the server does not answer", async () => {
    stand.line.freeze();
    const sending = push().catch((error: Error) => error.message);
    await new Promise((done) => setTimeout(done, 1500));
    await writer.stop(host.env, repo);
    expect(await sending).toBe("Stopped.");
    stand.line.thaw();
  });
});

describe.skipIf(isLinux)("git in WSL", () => {
  it("ends with the hook it has started", async () => {
    const folder = inLinux("mktemp -d /tmp/ade-git-XXXXXX");
    const mark = `4${Date.now() % 100_000}`;
    inLinux(`cd ${folder} && git init -q . && git config user.name T && git config user.email t@t &&
printf '#!/bin/sh\\ntouch ${folder}/begun\\nsh -c "sleep ${mark}"\\n' > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`);
    const commit = writer
      .run(LINUX, folder, (one) => one(["commit", "--allow-empty", "-F", "-"], { input: "no", canStop: true }))
      .catch((error: Error) => error.message);
    await until("the hook", async () => inLinux(`[ -e ${folder}/begun ] && echo yes || true`));
    await writer.stop(LINUX, folder);
    expect(await commit).toBe("Stopped.");
    expect(inLinux(`pgrep -fc "[s]leep ${mark}" || true`)).toBe("0");
    expect(inLinux(`ls ${folder}/.git/*.lock 2>/dev/null || true`)).toBe("");
    inLinux(`rm -rf ${folder}`);
  });
});
