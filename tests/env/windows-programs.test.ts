import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { findProgram } from "../../src/main/env/windows-programs";

const PLACES = ["@some/tool/bin/old.exe", "@some/tool/bin/tool.exe"];
let root: string;
const file = (...path: string[]) => {
  const place = join(root, ...path);
  mkdirSync(dirname(place), { recursive: true });
  writeFileSync(place, "");
  return place;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-programs-"));
  vi.stubEnv("PATH", [join(root, "npm"), join(root, "other")].join(delimiter));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it("finds the program behind the script that npm has put on PATH", () => {
  file("npm", "tool.cmd");
  expect(findProgram("tool", PLACES)).toBeUndefined();
  const program = file("npm", "node_modules", "@some", "tool", "bin", "tool.exe");
  expect(findProgram("tool", PLACES)).toBe(program);
  expect(findProgram("tool")).toBeUndefined();
  expect(findProgram("another", PLACES)).toBeUndefined();
});

it("takes a program on PATH before one inside of a package", () => {
  file("npm", "tool.cmd");
  file("npm", "node_modules", "@some", "tool", "bin", "tool.exe");
  const program = file("other", "tool.exe");
  expect(findProgram("tool", PLACES)).toBe(program);
});
