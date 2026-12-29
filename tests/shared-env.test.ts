import { expect, it } from "vitest";
import { joinEnv, normalizePath, spelled } from "../src/main/env/paths";
import { shellEnv } from "../src/shared/accounts";
import { distroOf, inOneCase, isHost, isWindows, pathsOf, usualShell } from "../src/shared/env";

it("knows a system of WSL from the computer itself, whatever that runs", () => {
  const all = ["win", "linux", "wsl:Debian"] as const;
  expect(all.map(distroOf)).toEqual([null, null, "Debian"]);
  expect(all.map(isHost)).toEqual([true, true, false]);
  expect(all.map(isWindows)).toEqual([true, false, false]);
  expect(all.map((env) => inOneCase(env, "A/b"))).toEqual(["a/b", "A/b", "A/b"]);
  expect(all.map(usualShell)).toEqual(["powershell", "linux", "wsl:Debian"]);
  expect(all.map(usualShell).map(shellEnv)).toEqual(all);
  expect(["cmd", "pwsh", "gitbash", "zsh"].map(shellEnv)).toEqual(["win", "win", "win", "linux"]);
});

it("gives Linux the same rules of paths with WSL and without", () => {
  expect(pathsOf("linux")).toEqual(pathsOf("wsl:Debian"));
  expect(joinEnv("linux", "/home/me/", "a\\b")).toBe("/home/me/a/b");
  expect(normalizePath("linux", "/home/me/../you")).toBe("/home/you");
  expect(spelled("linux", "/Home/")).toBe("/Home");
  expect(spelled("win", "C:\\Home\\")).toBe("c:\\home");
});
