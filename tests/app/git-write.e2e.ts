import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { host } from "../../src/main/env/host";
import { gitCheckout, gitNewBranch, gitPush } from "../../src/main/git/actions";
import { gitToPush } from "../../src/main/git/branches";
import { gitCommit, gitStage, gitUndoCommit } from "../../src/main/git/commit";
import { gitMerge } from "../../src/main/git/merge";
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
afterEach(() => vi.stubEnv("ADE_WSL_HOME", undefined));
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
  it("ticks, commits, pushes, switches and merges, with hooks that find what a terminal finds", async () => {
    const home = inLinux("mktemp -d /tmp/ade-home-XXXXXX");
    vi.stubEnv("ADE_WSL_HOME", home);
    const folder = `${home}/мой проект`;
    // What the files of the shell say belongs to nobody's message.
    inLinux(`mkdir -p ${home}/tools '${folder}' && cd '${folder}' &&
printf '#!/bin/sh\\necho checked >> ${home}/checked\\n' > ${home}/tools/lint-tool && chmod +x ${home}/tools/lint-tool &&
printf 'export PATH="$PATH:${home}/tools"\\necho hello\\necho trouble >&2\\n' > ${home}/.bash_profile &&
git init -q -b main . && git init -q --bare -b main ${home}/all.git && git remote add origin ${home}/all.git &&
git config user.name T && git config user.email t@t && echo one > a.txt && echo two > b.txt &&
for hook in pre-commit pre-push; do printf '#!/bin/sh\\nlint-tool || exit 1\\n' > .git/hooks/$hook; chmod +x .git/hooks/$hook; done`);
    const there = (command: string) => inLinux(`cd '${folder}' && ${command}`);
    await gitStage(writer, LINUX, folder, ["a.txt"], true);
    await gitCommit(writer, LINUX, folder, "Первый 'коммит'\n\n- $HOME");
    expect(there("git log -1 --format=%B")).toBe("Первый 'коммит'\n\n- $HOME");
    expect(there("git status --porcelain")).toBe("?? b.txt");
    await gitPush(writer, LINUX, folder, await gitToPush(LINUX, folder));
    expect(inLinux(`git -C ${home}/all.git log --format=%s main`)).toBe("Первый 'коммит'");
    await gitNewBranch(writer, LINUX, folder, "side");
    await gitStage(writer, LINUX, folder, ["b.txt"], true);
    await gitCommit(writer, LINUX, folder, "second");
    await gitCheckout(writer, LINUX, folder, "main");
    expect(await gitMerge(writer, LINUX, folder, "side")).toBe("merged");
    expect(inLinux(`cat ${home}/checked`).split("\n")).toHaveLength(3);
    // A filter is a program as well.
    there(`printf '#!/bin/sh\\ntr a-z A-Z\\n' > ${home}/tools/shout && chmod +x ${home}/tools/shout`);
    there("git config filter.shout.clean shout && echo '*.up filter=shout' > .gitattributes && echo loud > c.up");
    await gitStage(writer, LINUX, folder, ["c.up"], true);
    expect(there("git show :c.up")).toBe("LOUD");
    // A refusal is shown without the words of the shell.
    there("printf '#!/bin/sh\\necho no >&2\\nexit 1\\n' > .git/hooks/pre-commit");
    await expect(gitUndoCommit(writer, LINUX, folder, there("git rev-parse HEAD"))).resolves.toBeUndefined();
    await expect(gitCommit(writer, LINUX, folder, "third")).rejects.toThrow(/^no$/);
    inLinux(`rm -rf ${home}`);
  }, 60_000);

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
