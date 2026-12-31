import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { configuredHosts, keyProblem } from "../../src/main/env/ssh";
import { schemas } from "../../src/main/ipc/schemas";
import { whyNoSetup, whyNot } from "../../src/main/machines/reasons";
import { type Machine, readAddress, targetOf } from "../../src/shared/machines";

const root = mkdtempSync(join(tmpdir(), "ade-address-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const at = (address: string, more: Partial<Machine> = {}) => targetOf({ address, login: "auto", ...more });

describe("the address of a server", () => {
  it.each([
    ["server", { host: "server" }],
    ["me@server.example", { user: "me", host: "server.example" }],
    [" me@10.0.0.1:2222 ", { user: "me", host: "10.0.0.1", port: 2222 }],
    ["DOMAIN\\me@server", { user: "DOMAIN\\me", host: "server" }],
    ["me@[fe80::1]:22", { user: "me", host: "fe80::1", port: 22 }],
    ["ssh me@server", { user: "me", host: "server" }],
    ["ssh -p 2222 me@server", { user: "me", host: "server", port: 2222 }],
    ["ssh me@server -p2222", { user: "me", host: "server", port: 2222 }],
    ["ssh.exe -l me -i ~/.ssh/key server", { user: "me", host: "server", keyFile: "~/.ssh/key" }],
    ['ssh -i "C:\\My keys\\id" me@server', { user: "me", host: "server", keyFile: "C:\\My keys\\id" }],
    ["-p 22 server", { host: "server", port: 22 }],
    // The name of a server may be that of the program.
    ["ssh", { host: "ssh" }],
  ])("%s is one", (address, target) => {
    expect(at(address)).toEqual(target);
  });

  // `ssh -oProxyCommand=…` starts a program.
  it.each([
    "",
    "-oProxyCommand=calc",
    "me@-oProxyCommand=calc",
    "-l@server",
    "a b",
    "server:0",
    "server:70000",
    "a;b",
    "$(x)",
    "ssh -p 0 server",
    "ssh -p server",
    "ssh -l -oProxyCommand=calc server",
    "ssh server -oProxyCommand=calc",
    "ssh server rm -rf",
    "ssh server uptime",
    "ssh -i",
  ])("%j is none", (address) => {
    expect(at(address)).toBeNull();
  });

  it("names the option that is not taken over from a command", () => {
    expect(readAddress("ssh -A me@server")).toEqual({ option: "-A" });
    expect(readAddress("ssh -J jump me@server")).toEqual({ option: "-J" });
    expect(readAddress("two words")).toEqual({ isWrong: true });
  });

  it("goes with the key the user has chosen, and with none for a password", () => {
    const command = "ssh -i one me@server";
    expect(at(command, { login: "key", keyFile: "two" })?.keyFile).toBe("two");
    expect(at(command, { login: "key" })?.keyFile).toBe("one");
    expect(at(command, { login: "password", keyFile: "two" })?.keyFile).toBeUndefined();
  });

  it("is checked once more before it gets into the settings", () => {
    const machine = { id: "11111111-1111-4111-8111-111111111111", name: "A", login: "auto" };
    const accepts = (address: string) =>
      schemas.updateSettings.safeParse([{ machines: [{ ...machine, address }] }]).success;
    expect(accepts("me@server")).toBe(true);
    expect(accepts("-oProxyCommand=calc")).toBe(false);
  });
});

describe("the settings of `ssh`", () => {
  it("name the servers that are offered, but no patterns", async () => {
    const file = join(root, "config");
    vi.stubEnv("ADE_SSH_CONFIG", file);
    expect(await configuredHosts()).toEqual([]);
    writeFileSync(file, "Host one two\n  HostName 10.0.0.1\nHost *.example !bad ?\nhost=three # home\nHost one -x\n");
    expect(await configuredHosts()).toEqual(["one", "two", "three"]);
  });
});

describe("a key file", () => {
  it("is looked at before it is used", async () => {
    const [own, putty] = [join(root, "own"), join(root, "key.ppk")];
    writeFileSync(own, "-----BEGIN OPENSSH PRIVATE KEY-----\n");
    writeFileSync(putty, "PuTTY-User-Key-File-3: ssh-ed25519\n");
    expect(await keyProblem(own)).toBeUndefined();
    expect(await keyProblem(putty)).toContain("PuTTYgen");
    expect(await keyProblem(join(root, "none"))).toContain("There is no key file");
  });
});

describe("why it does not work", () => {
  it.each([
    ["ssh: Could not resolve hostname box: No such host is known.", "no server with the name “box”"],
    ["ssh: connect to host box port 22: Connection refused", "accepts no SSH connection"],
    ["ssh: connect to host box port 22: Connection timed out", "does not answer"],
    ["me@box: Permission denied (publickey).", "takes only keys"],
    ["me@box: Permission denied (publickey,password).", "has refused the login"],
    ["@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.", 'ssh-keygen -R "box"'],
    ["@ WARNING: UNPROTECTED PRIVATE KEY FILE! @\nme@box: Permission denied (publickey).", "can be read by others"],
    ['Load key "x": invalid format\nme@box: Permission denied (publickey).', "format of OpenSSH"],
    ["config: line 3: Bad configuration option: foo", "~/.ssh/config"],
  ])("is said in plain words, with those of `ssh` below: %s", (said, words) => {
    const reason = whyNot(said, "box");
    expect(reason).toContain(words);
    expect(reason.endsWith(`\n${said}`)).toBe(true);
  });

  it("leaves out words that `ssh` has written as numbers", () => {
    const said = "ssh: Could not resolve hostname box: \\335\\362\\356\\362 \\365\\356\\361\\362. ";
    expect(whyNot(`${said}\nLoad key "C:\\123\\x"`, "box")).toMatch(
      /\nssh: Could not resolve hostname box\nLoad key "C:\\123\\x"$/,
    );
  });

  it("names a changed key as `ssh` has kept it, but nothing that a shell would run", () => {
    const changed = (name: string) =>
      whyNot(`REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key for ${name} has changed and you have requested`, "box");
    expect(changed("[box.example.com]:2222")).toContain('ssh-keygen -R "[box.example.com]:2222"');
    expect(changed("fe80::1")).toContain('ssh-keygen -R "fe80::1"');
    expect(changed("$(reboot)")).toContain('ssh-keygen -R "box"');
  });

  it("stays as it was said if nobody knows it", () => {
    expect(whyNot("kex_exchange_identification: read", "box")).toBe("kex_exchange_identification: read");
  });

  it("is known for the setup, too", () => {
    expect(whyNoSetup("tar: write error: No space left on device", 2)).toContain("no room");
    expect(whyNoSetup("tar: node: Wrote only 1536 of 10240 bytes", 2)).toContain("no room");
    expect(whyNoSetup("mkdir: cannot create directory 'x': Permission denied", 1)).toContain("no right to write");
    expect(whyNoSetup("sh: node: Permission denied", 126)).toContain("noexec");
  });
});
