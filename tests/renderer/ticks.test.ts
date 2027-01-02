import { expect, it } from "vitest";
import { tickOf, withWanted } from "../../src/renderer/files/ticks";
import type { GitFileChange } from "../../src/shared/git";

const change = (path: string, staged?: GitFileChange["staged"], status = "M"): GitFileChange => ({
  path,
  status,
  ...(staged && { staged }),
});

it("ticks a folder when all in it is ticked, and fills it by half when a part is", () => {
  expect(tickOf([change("a"), change("b")])).toBe("none");
  expect(tickOf([change("a", "all"), change("b", "all")])).toBe("all");
  expect(tickOf([change("a", "all"), change("b")])).toBe("part");
  expect(tickOf([change("a", "part")])).toBe("part");
  expect(tickOf([])).toBeUndefined();
});

it("leaves conflicts and repositories inside of this one out of it", () => {
  const nested: GitFileChange = { path: "nested/", status: "?", dir: true };
  expect(tickOf([change("a", "all"), change("b", undefined, "U"), nested])).toBe("all");
  expect(tickOf([change("b", undefined, "U"), nested])).toBeUndefined();
});

it("shows what the user has clicked before git has done it", () => {
  const before = [change("a", "part"), change("b", "all"), change("c")];
  const wanted = new Map([
    ["a", true],
    ["b", false],
  ]);
  expect(withWanted(before, wanted)).toEqual([change("a", "all"), change("b"), change("c")]);
  expect(withWanted(before, new Map())).toBe(before);
});
