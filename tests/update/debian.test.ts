import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ABOUT } from "../../src/main/env/installation";
import { RefusedByUser } from "../../src/main/update/contract";
import { debian } from "../../src/main/update/debian";
import { placementOf } from "../../src/main/update/placement";
import { setLanguage } from "../../src/shared/texts";

const FILE = { for: "x", name: "x.deb", url: "x", sha256: "x", size: 10, unpacked: 100 };

/** Stand-ins take the place of the programs of the system: nothing is installed. */
describe.runIf(process.platform === "linux")("a package of Debian", () => {
  let root: string;
  let bin: string;

  const standIn = (name: string, script: string) =>
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  const copy = () => ({ program: join(root, "app"), args: [], data: root });
  const place = () => debian("linux-x64-deb", copy());

  beforeEach(() => {
    setLanguage("en");
    root = mkdtempSync(join(tmpdir(), "ade-debian-"));
    bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(root, ABOUT), JSON.stringify({ version: "0.1.0" }));
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("is known by the package manager that owns the program", async () => {
    standIn("dpkg-query", `[ "$1 $2" = "-S ${join(root, "app")}" ]`);
    expect((await placementOf(copy()))?.takes).toBe(`linux-${process.arch}-deb`);
    standIn("dpkg-query", "exit 1");
    expect((await placementOf(copy()))?.takes).toBe(`linux-${process.arch}`);
  });

  it("is installed by the system with the rights of the administrator", async () => {
    standIn("pkexec", `printf '%s\\n' "$@" > "${root}/asked"; echo '{"version":"0.2.0"}' > "${root}/${ABOUT}"`);
    await place().prepare(FILE);
    await place().place("/tmp/a package.deb", "0.2.0");
    expect(readFileSync(join(root, "asked"), "utf8")).toBe("apt-get\ninstall\n-y\n/tmp/a package.deb\n");
    // Only the restart is left, and the app does it itself.
    expect([await place().finish(true), await place().finish(false)]).toEqual([true, false]);
    expect(await place().resume("0.2.0")).toBe(false);
  });

  it("tells a closed question from a failure", async () => {
    standIn("pkexec", "exit 126");
    await expect(place().place("x.deb", "0.2.0")).rejects.toBeInstanceOf(RefusedByUser);
    standIn("pkexec", "echo 'E: The lock is taken' >&2; exit 100");
    await expect(place().place("x.deb", "0.2.0")).rejects.toThrow("not installed the package. E: The lock is taken");
  });

  it("is not believed if another version is there afterwards", async () => {
    standIn("pkexec", "exit 0");
    await expect(place().place("x.deb", "0.2.0")).rejects.toThrow("Another version is in its place");
  });

  it("says before the download that it cannot be installed", async () => {
    standIn("pkexec", "exit 0");
    await expect(place().prepare({ ...FILE, size: 1e15 })).rejects.toThrow("not enough free space");
    vi.stubEnv("PATH", join(root, "nowhere"));
    await expect(place().prepare(FILE)).rejects.toThrow("pkexec");
  });
});
