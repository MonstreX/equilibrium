import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { noticesOf } from "../scripts/notices";
import { ABOUT, placeFor } from "../src/main/env/installation";
import { factsOf } from "../src/main/facts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ade-facts-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("tells the version and, in a package, the commit it was built from", async () => {
  expect(await factsOf("0.1.0", root)).toEqual({ version: "0.1.0" });
  writeFileSync(join(root, ABOUT), JSON.stringify({ version: "0.1.0", commit: "abc1234", changed: false }));
  expect(await factsOf("0.1.0", root)).toEqual({ version: "0.1.0", commit: "abc1234" });
  writeFileSync(join(root, ABOUT), JSON.stringify({ version: "0.1.0", commit: "abc1234", changed: true }));
  expect(await factsOf("0.1.0", root)).toEqual({ version: "0.1.0", commit: "abc1234+" });
  // Built from an archive of the sources, without git.
  writeFileSync(join(root, ABOUT), JSON.stringify({ version: "0.1.0" }));
  expect(await factsOf("0.1.0", root)).toEqual({ version: "0.1.0" });
  writeFileSync(join(root, ABOUT), "torn");
  expect(await factsOf("0.1.0", root)).toEqual({ version: "0.1.0" });
});

it("updates the app where it is, and installs it anew among the programs of the user", () => {
  const [before, usual] = [join(root, "before"), join(root, "usual")];
  expect(placeFor(before, usual)).toBe(usual);
  // A folder of somebody else with the same name is not ours.
  mkdirSync(before);
  expect(placeFor(before, usual)).toBe(usual);
  writeFileSync(join(before, ABOUT), "{}");
  expect(placeFor(before, usual)).toBe(before);
  // An update that was interrupted between its two steps is finished where it began.
  renameSync(before, `${before}.previous`);
  expect(placeFor(before, usual)).toBe(before);
});

it("gathers the licences of others", () => {
  const folder = join(root, "one");
  for (const place of ["one", "resources/licenses", "src/renderer/sounds"])
    mkdirSync(join(root, place), { recursive: true });
  writeFileSync(join(root, "resources/licenses/icons.txt"), "Licence of the icons");
  writeFileSync(join(root, "src/renderer/sounds/README.md"), "Where the sounds are from");
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "one", version: "1.2.3", license: "MIT" }));
  writeFileSync(join(folder, "LICENSE.md"), "Copyright of One");
  writeFileSync(join(folder, "index.js"), "code");
  const text = noticesOf([folder], root);
  for (const part of ["Licence of the icons", "Where the sounds are from", "one 1.2.3 (MIT)", "Copyright of One"]) {
    expect(text).toContain(part);
  }
  expect(text).not.toContain("code");
});
