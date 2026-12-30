import { beforeEach, expect, it, vi } from "vitest";

const run = vi.hoisted(() => ({ runIn: vi.fn() }));
vi.mock("../../src/main/env/run", async (original) => ({ ...(await original<object>()), ...run }));
const { surePath } = await import("../../src/main/env/folders");
const { setLanguage } = await import("../../src/shared/texts");

const says = (stdout: string, code = 0) => ({ code, stdout, stderr: "" });
beforeEach(() => {
  setLanguage("en");
  run.runIn.mockReset();
});

it("tells a missing folder from a system that does not answer", async () => {
  run.runIn.mockResolvedValueOnce(says("", 1)).mockResolvedValueOnce(says("none\n"));
  expect(await surePath("wsl:Any", "/p")).toBeNull();
  run.runIn.mockResolvedValue(says("", 1));
  await expect(surePath("wsl:Any", "/p")).rejects.toThrow("did not answer");
});

it("finds a folder that is made between its two questions", async () => {
  run.runIn
    .mockResolvedValueOnce(says("", 1))
    .mockResolvedValueOnce(says("there\n"))
    .mockResolvedValueOnce(says("/p\n"));
  expect(await surePath("wsl:Any", "/p")).toBe("/p");
});
