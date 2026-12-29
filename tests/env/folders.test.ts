import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { conversationsFolder } from "../../src/main/agents/claude/folders";
import { findFolder } from "../../src/main/env/folders";

afterEach(() => vi.unstubAllEnvs());

describe("findFolder", () => {
  it("tells a folder that is gone from a drive that is not there", async () => {
    const root = mkdtempSync(join(tmpdir(), "ade-find-"));
    expect(await findFolder("win", root)).toBe("there");
    expect(await findFolder("win", join(root, "none"))).toBe("gone");
    rmSync(root, { recursive: true });
    expect(await findFolder("win", "\\\\ade-no-such-server\\share\\folder")).toBe("unknown");
  });

  it("does not take a system that cannot be started for a missing folder", async () => {
    vi.stubEnv("PATH", "");
    expect(await findFolder("wsl:Any", "/home/me/p")).toBe("unknown");
    // The home folder is known from an earlier call.
    vi.stubEnv("ADE_WSL_HOME", "/home/me");
    await expect(conversationsFolder("wsl:Any", "/home/me/p")).rejects.toThrow("did not answer");
  });
});
