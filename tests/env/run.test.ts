import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanEnv } from "../../src/main/env/exec";
import { wslLoginArgs } from "../../src/main/env/run";

describe("cleanEnv", () => {
  beforeEach(() => {
    vi.stubEnv("CLAUDECODE", "1");
    vi.stubEnv("CLAUDE_CONFIG_DIR", "C:\\other");
    vi.stubEnv("WARP_CLIENT_VERSION", "x");
    // The core has it; with it every Electron app started from a terminal would come up without a window.
    vi.stubEnv("ELECTRON_RUN_AS_NODE", "1");
    vi.stubEnv("KEEP_ME", "yes");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("drops variables of the terminal and agent the app was started from", () => {
    const env = cleanEnv();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(env.WARP_CLIENT_VERSION).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.KEEP_ME).toBe("yes");
  });

  it("sets given variables and removes null ones", () => {
    const env = cleanEnv({ CLAUDE_CONFIG_DIR: "C:\\acc2", KEEP_ME: null });
    expect(env.CLAUDE_CONFIG_DIR).toBe("C:\\acc2");
    expect(env.KEEP_ME).toBeUndefined();
  });

  it("replaces a variable written in other letters", () => {
    vi.stubEnv("Keep_Path", "old");
    const env = cleanEnv({ KEEP_PATH: "new" });
    expect(Object.entries(env).filter(([key]) => /^keep_path$/i.test(key))).toEqual([["KEEP_PATH", "new"]]);
  });
});

describe("wslLoginArgs", () => {
  it("quotes the command and hides output of the startup files", () => {
    const args = wslLoginArgs("Ubuntu", ["claude", "-p", "it's"], "/home/me/a b", {
      CLAUDE_CONFIG_DIR: "/x y",
      SKIP: null,
    });
    expect(args.slice(0, 5)).toEqual(["-d", "Ubuntu", "--exec", "bash", "-c"]);
    expect(args[5]).toMatch(/^exec 3>&1 1>\/dev\/null; .*exec bash -lic "\$0"/);
    expect(args[6]).toBe("cd '/home/me/a b' && exec env 'CLAUDE_CONFIG_DIR=/x y' 'claude' '-p' 'it'\\''s' 1>&3 3>&-");
  });
});
