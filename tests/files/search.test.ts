import { describe, expect, it } from "vitest";
import { pickFiles } from "../../src/main/files/search";

describe("pickFiles", () => {
  const files = ["src/app/main.ts", "docs/main/read.md", "main.ts", "src/domain.ts"];

  it("puts the name of the file before its folder", () => {
    expect(pickFiles(files, "MAIN")).toEqual(["main.ts", "src/app/main.ts", "src/domain.ts", "docs/main/read.md"]);
  });

  it("understands a path typed with backslashes", () => {
    expect(pickFiles(files, "app\\ma")).toEqual(["src/app/main.ts"]);
  });
});
