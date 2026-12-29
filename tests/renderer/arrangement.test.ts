import { expect, it } from "vitest";
import { ARRANGEMENTS, rearranged, sideOf } from "../../src/shared/arrangement";

it("knows the side of a panel in every order", () => {
  const sides = ARRANGEMENTS.map((one) => `${sideOf(one, "projects")} ${sideOf(one, "files")}`);
  expect(sides).toEqual(["left right", "right left", "left left", "left left", "right right", "right right"]);
});

it("keeps the place of a hidden panel", () => {
  expect(rearranged("projects-main-files", ["projects", "files", "main"])).toBe("projects-files-main");
  expect(rearranged("files-projects-main", ["main", "projects"])).toBe("files-main-projects");
  expect(rearranged("projects-main-files", ["what", "ever"])).toBe("projects-main-files");
});
