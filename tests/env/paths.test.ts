import { describe, expect, it } from "vitest";
import { host } from "../../src/main/env/host";
import { locate } from "../../src/main/env/locate";
import {
  baseName,
  claudeProjectKey,
  envPath,
  hostPath,
  joinEnv,
  windowsToWsl,
  wslToWindows,
} from "../../src/main/env/paths";
import { powershellQuote, shellQuote } from "../../src/shared/quote";

describe("paths between Windows and WSL", () => {
  it("maps drives to /mnt", () => {
    expect(windowsToWsl("E:\\dev\\мой проект")).toBe("/mnt/e/dev/мой проект");
    expect(windowsToWsl("C:\\")).toBe("/mnt/c");
  });

  it("strips the distro share", () => {
    expect(windowsToWsl("\\\\wsl.localhost\\Ubuntu\\home\\me")).toBe("/home/me");
    expect(windowsToWsl("\\\\wsl$\\Ubuntu")).toBe("/");
  });

  it("maps paths inside a distro back to Windows", () => {
    expect(wslToWindows("Ubuntu", "/home/me/app")).toBe("\\\\wsl.localhost\\Ubuntu\\home\\me\\app");
    expect(wslToWindows("Ubuntu", "/mnt/e/dev/x")).toBe("E:\\dev\\x");
    expect(wslToWindows("Ubuntu", "/mnt/e")).toBe("E:\\");
  });

  it("keeps Windows paths of Windows projects", () => {
    expect(hostPath("win", "E:\\dev")).toBe("E:\\dev");
    expect(envPath("win", "E:\\dev")).toBe("E:\\dev");
    expect(envPath("wsl:Ubuntu", "E:\\dev")).toBe("/mnt/e/dev");
  });

  it("finds the distro of a folder picked in Windows", () => {
    expect(locate("\\\\wsl.localhost\\Ubuntu\\home\\me")).toEqual({ env: "wsl:Ubuntu", path: "/home/me" });
    expect(locate("\\\\wsl$\\Ubuntu")).toEqual({ env: "wsl:Ubuntu", path: "/" });
    expect(locate("E:\\dev")).toEqual({ env: host.env, path: "E:\\dev" });
  });

  it("joins with the separator of the environment", () => {
    expect(joinEnv("win", "E:\\dev\\", "a/b", "c.ts")).toBe("E:\\dev\\a\\b\\c.ts");
    expect(joinEnv("wsl:X", "/home/me", "a\\b")).toBe("/home/me/a/b");
  });
});

describe("names and quoting", () => {
  it("takes the last path segment", () => {
    expect(baseName("E:\\dev\\shop\\")).toBe("shop");
    expect(baseName("/home/me/app")).toBe("app");
  });

  it("builds the folder name Claude Code uses", () => {
    expect(claudeProjectKey("C:\\Users\\someone")).toBe("C--Users-someone");
    expect(claudeProjectKey("/home/me/my_app")).toBe("-home-me-my-app");
  });

  it("quotes values for shells", () => {
    expect(shellQuote("it's $HOME")).toBe("'it'\\''s $HOME'");
    expect(powershellQuote("it's $x")).toBe("'it''s $x'");
  });
});
