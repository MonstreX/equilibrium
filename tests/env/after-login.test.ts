import { beforeEach, expect, it, vi } from "vitest";

const answers = vi.hoisted(() => ({ told: {} as Record<string, string> }));
vi.mock("../../src/main/env/exec", () => ({
  run: async (file: string) => {
    const stdout = answers.told[file];
    return stdout === undefined ? { code: 1, stdout: "", stderr: "not found" } : { code: 0, stdout, stderr: "" };
  },
}));

import { afterLogin } from "../../src/main/env/after-login";

beforeEach(() => {
  answers.told = { busctl: "b true\n", loginctl: "yes\n", "systemd-run": "" };
  vi.spyOn(process, "getuid").mockReturnValue(1000);
});
// Windows has no such function, and nothing to replace.
process.getuid ??= () => 1000;

it("leaves a program as it is where it goes on after the login", async () => {
  answers.told.busctl = "b false\n";
  expect(await afterLogin()).toEqual({ ends: false, before: [] });
  // Without systemd nobody asks.
  answers.told = {};
  expect(await afterLogin()).toEqual({ ends: false, before: [] });
});

it("starts a program apart where only this helps, and says so where nothing helps", async () => {
  expect(await afterLogin()).toEqual({ ends: false, before: ["systemd-run", "--user", "--scope", "--quiet"] });
  answers.told.loginctl = "no\n";
  expect(await afterLogin()).toEqual({ ends: true, before: [] });
  answers.told = { busctl: "b true\n", loginctl: "yes\n" };
  expect(await afterLogin()).toEqual({ ends: true, before: [] });
});

it("does not think of it for the administrator, whose programs are left alone", async () => {
  vi.spyOn(process, "getuid").mockReturnValue(0);
  answers.told.loginctl = "no\n";
  expect(await afterLogin()).toEqual({ ends: false, before: [] });
});
