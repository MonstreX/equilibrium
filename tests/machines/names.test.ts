import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { withEncoding } from "../../src/main/env/login-variables";
import { hostPath } from "../../src/main/env/paths";
import { runIn, spawnIn } from "../../src/main/env/run";
import { argsThere, envHere, envThere, projectHere, shellHere, shellThere } from "../../src/main/machines/names";
import { NEVER_ON_SERVER, ON_SERVER, SHOWING, WAYS } from "../../src/main/machines/ways";
import type { EnvId, Project } from "../../src/shared/types";

const SERVER: EnvId = "ssh:a";

describe("the names of a server", () => {
  it("come back as they were", () => {
    expect(envHere("a")).toBe(SERVER);
    expect(envThere("a", SERVER)).toBe("linux");
    for (const shell of ["linux", "bash", "fish"]) expect(shellThere("a", shellHere("a", shell))).toBe(shell);
    expect(shellHere("a", "linux")).toBe("ssh:a");
    expect(shellHere("a", "bash")).toBe("ssh:a/bash");
  });

  it("of another computer stay as they are, so that the core there refuses them", () => {
    expect(envThere("a", "win")).toBe("win");
    expect(envThere("a", "ssh:ab")).toBe("ssh:ab");
    expect(shellThere("a", "powershell")).toBe("powershell");
    expect(shellThere("a", "ssh:ab/bash")).toBe("ssh:ab/bash");
  });

  it("are changed only where a system or a shell is meant", () => {
    const commands = [{ id: "c", name: "ssh:a", command: "echo ssh:a", shell: "bash" }];
    const project = { id: "p", name: "linux", path: "/linux", env: "linux", commands } as unknown as Project;
    const here = projectHere("a", { ...project, recent: [{ shell: "linux" }, { commandId: "c" }] });
    expect(here).toMatchObject({
      ...{ name: "linux", path: "/linux", env: "ssh:a", recent: [{ shell: "ssh:a" }, { commandId: "c" }] },
      commands: [{ name: "ssh:a", command: "echo ssh:a", shell: "ssh:a/bash" }],
    });
    expect(argsThere("a", "updateProject", ["p", { name: "ssh:a", commands: here.commands }])).toEqual([
      "p",
      { name: "ssh:a", commands },
    ]);
    expect(argsThere("a", "termWrite", ["t", "ssh:a"])).toEqual(["t", "ssh:a"]);
    // The words the user looks for, and the name of a conversation.
    expect(argsThere("a", "findTexts", ["ssh:a", SERVER])).toEqual(["ssh:a", "linux"]);
    const ref = { env: SERVER, provider: "claude", sessionId: "ssh:a" };
    expect(argsThere("a", "renameSession", [ref, "ssh:a"])).toEqual([{ ...ref, env: "linux" }, "ssh:a"]);
    expect(argsThere("a", "deleteSession", [ref, [ref]])).toEqual([
      { ...ref, env: "linux" },
      [{ ...ref, env: "linux" }],
    ]);
  });
});

describe("a call that has gone the wrong way", () => {
  it("runs nothing on this computer", async () => {
    const words = "cannot be done on this computer";
    await expect(runIn(SERVER, "node", ["-v"])).rejects.toThrow(words);
    expect(() => spawnIn({ env: SERVER, command: "node", args: [], cwd: "/" })).toThrow(words);
    expect(() => hostPath(SERVER, "/etc/hosts")).toThrow(words);
  });
});

describe("the ways of the calls", () => {
  it("are known for all that work on a server", () => {
    const lists = [ON_SERVER, NEVER_ON_SERVER, SHOWING];
    for (const method of lists.flatMap((list) => [...list])) expect(WAYS).toHaveProperty(method);
    expect([...ON_SERVER].filter((method) => NEVER_ON_SERVER.has(method))).toEqual([]);
    // These never leave this computer, so they cannot be allowed there.
    expect([...ON_SERVER].filter((method) => ["own", "all", "request"].includes(WAYS[method]))).toEqual([]);
  });

  it("are those of every call of the core, also of one that is added later", () => {
    const table = readFileSync(resolve(import.meta.dirname, "../../src/main/machines/ways.ts"), "utf8");
    expect(table).toContain("Record<CoreMethod, Way>");
    expect(table).not.toMatch(/\bas\s+(?!const)|Partial</);
  });
});

it("the terminals on a server can write every language", () => {
  expect(withEncoding({ HOME: "/h" })).toEqual({ HOME: "/h", LANG: "C.UTF-8" });
  expect(withEncoding({ LANG: "", LC_ALL: "" }).LANG).toBe("C.UTF-8");
  for (const own of [{ LANG: "de_DE.UTF-8" }, { LC_ALL: "C" }, { LC_CTYPE: "ru_RU.UTF-8" }]) {
    expect(withEncoding(own)).toEqual(own);
  }
});
