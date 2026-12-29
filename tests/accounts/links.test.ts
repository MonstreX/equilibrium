import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { linkFolder, makeFolder } from "../../src/main/env/folders";
import { describeSharing, describeSharingInWindows, twoProfiles } from "./share-cases";

vi.mock("../../src/main/env/folders", async (original) => {
  const real = await original<typeof import("../../src/main/env/folders")>();
  return { ...real, linkFolder: vi.fn(real.linkFolder) };
});

const root = realpathSync(mkdtempSync(join(tmpdir(), "ade-links-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describeSharing("win", root, "C:\\dev\\x");
describeSharingInWindows(root);

it("takes everything back if the link cannot be made", async () => {
  const { shared, own, write, read, share, merge } = await twoProfiles("win", root, "C:\\dev\\x");
  await write(own, "a.jsonl", "1");
  vi.mocked(linkFolder).mockRejectedValueOnce(new Error("no rights"));
  await expect(merge()).rejects.toThrow("no rights");
  expect(readdirSync(shared)).toEqual([]);
  expect(await read(own, "a.jsonl")).toBe("1");
  await write(own, "a.jsonl", "1 2");
  await merge();
  expect(await share()).toEqual({ status: "ok" });
  expect(await read(shared, "a.jsonl")).toBe("1 2");
});

it("keeps both parts if an agent makes the folder anew during the merge", async () => {
  const { shared, own, write, read, share, merge } = await twoProfiles("win", root, "C:\\dev\\x");
  await write(own, "a.jsonl", "1");
  vi.mocked(linkFolder).mockImplementationOnce(async () => {
    await makeFolder("win", own);
    await write(own, "b.jsonl", "2");
    throw new Error("EEXIST");
  });
  await expect(merge()).rejects.toThrow("created the folder");
  expect(await share()).toMatchObject({ status: "merge", files: 1 });
  await merge();
  expect(await read(shared, "a.jsonl")).toBe("1");
  expect(await read(shared, "b.jsonl")).toBe("2");
});
