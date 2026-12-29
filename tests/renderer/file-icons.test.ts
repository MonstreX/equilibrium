import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { iconOf } from "../../src/renderer/icons/icons";
import { ALL_TYPES, FOLDER, typeOfFile, typeOfFolder, UNKNOWN } from "../../src/renderer/icons/types";

const ICONS = resolve(import.meta.dirname, "../../resources/icons");
const filesOf = (set: string) => readdirSync(join(ICONS, set)).map((name) => name.replace(".svg", ""));

describe("the type of a file", () => {
  it.each([
    ["main.ts", "typescript"],
    ["MAIN.TS", "typescript"],
    ["types.d.ts", "typescript-def"],
    ["home.blade.php", "laravel"],
    ["index.php", "php"],
    ["package.json", "nodejs"],
    ["data.package.json", "json"],
    ["Dockerfile", "docker"],
    ["Dockerfile.dev", "docker"],
    [".env", "tune"],
    [".env.local", "tune"],
    [".gitignore", "git"],
    ["LICENSE", "license"],
    ["archive.tar.gz", "zip"],
    ["a.b.c.md", "markdown"],
  ])("%s is %s", (name, material) => {
    expect(typeOfFile(name).material).toBe(material);
  });

  it("is the plain one for everything else", () => {
    for (const name of ["", ".", "..", "name", "name.", "a.unknown", "constructor", "x.constructor", "__proto__"]) {
      expect(typeOfFile(name), name).toBe(UNKNOWN);
      expect(typeOfFolder(name), name).toBe(FOLDER);
    }
  });
});

describe("the kind of a folder", () => {
  it.each([
    ["src", "sourceRoot", "folder-src"],
    ["SRC", "sourceRoot", "folder-src"],
    ["crates", "sourceRoot", "folder-packages"],
    ["far2l-source", "sourceRoot", "folder-src"],
    ["my.src", "sourceRoot", "folder-src"],
    ["e2e", "testRoot", "folder-test"],
    ["unit_tests", "testRoot", "folder-test"],
    ["my__tests", "testRoot", "folder-test"],
    ["_test", "testRoot", "folder-test"],
    [".src", "sourceRoot", "folder-src"],
    ["node_modules", "excludeRoot", "folder-node"],
    ["target", "excludeRoot", "folder-dist"],
    ["vendor", "excludeRoot", "folder-lib"],
    ["assets", "resourcesRoot", "folder-resource"],
    ["docs", "folder", "folder-docs"],
  ])("of %s is %s", (name, jetbrains, material) => {
    expect(typeOfFolder(name)).toEqual({ jetbrains, material });
  });

  it("is the plain one if a name only looks like a usual one", () => {
    for (const name of ["resource", "latest", "opensource", "source-map", "tests2"]) {
      const { jetbrains } = typeOfFolder(name);
      expect(jetbrains, name).toBe("folder");
    }
  });

  it("is told by an icon of its own, open and closed, in both kinds of themes", () => {
    for (const set of ["jetbrains", "mono"] as const) {
      const all = [true, false].flatMap((dark) =>
        ["src", "tests", "dist", "assets", "other"].flatMap((name) =>
          (["open", "closed"] as const).map((folder) => iconOf(set, dark, name, folder)),
        ),
      );
      expect(new Set(all).size).toBe(20);
    }
  });

  it("is told by the form in the black and white set, for nothing but the greys of the plain folder is there", () => {
    for (const dark of [true, false]) {
      const greys = dark ? ["#43454A", "#CED0D6"] : ["#6C707E", "#EBECF0"];
      for (const name of ["src", "tests", "dist", "assets", "other"]) {
        for (const folder of ["open", "closed"] as const) {
          const svg = decodeURIComponent(iconOf("mono", dark, name, folder) ?? "").replace(/<mask.*<\/mask>/, "");
          const used = new Set(svg.match(/#[0-9A-Fa-f]{6}/g));
          expect([...used].filter((color) => !greys.includes(color))).toEqual([]);
        }
      }
    }
  });

  it("gives an open folder the colours of the closed one", () => {
    for (const [name, file] of [
      ["src", "sourceRoot"],
      ["tests", "testRoot"],
      ["dist", "excludeRoot"],
      ["assets", "resourcesRoot"],
    ] as const) {
      for (const dark of [true, false]) {
        const closed = readFileSync(join(ICONS, "jetbrains", `${file}${dark ? "_dark" : ""}.svg`), "utf8");
        const open = decodeURIComponent(iconOf("jetbrains", dark, name, "open") ?? "");
        const colors = closed.match(/#[0-9A-F]{6}/g) ?? [];
        expect(colors.length).toBeGreaterThan(1);
        for (const color of colors) expect(open, `${file} ${dark}`).toContain(color);
      }
    }
  });
});

describe("the icons", () => {
  it("are all there, for every type, both kinds of themes and open folders", () => {
    for (const set of ["jetbrains", "material", "mono"] as const) {
      for (const dark of [true, false]) {
        for (const name of ["main.ts", "main.go", "main.cs", "style.css", "a.toml", "nothing"]) {
          expect(iconOf(set, dark, name), `${set} ${name}`).toBeTruthy();
        }
        const [open, closed] = (["open", "closed"] as const).map((folder) => iconOf(set, dark, "src", folder));
        expect(open && closed).toBeTruthy();
        expect(open).not.toBe(closed);
      }
    }
    expect(iconOf("jetbrains", true, "a.toml")).not.toBe(iconOf("jetbrains", false, "a.toml"));
    expect(iconOf("material", true, "a.toml")).not.toBe(iconOf("material", false, "a.toml"));
  });

  it("have a file for every name, and no file lies there for nothing", () => {
    const material = ALL_TYPES.flatMap(({ material: name }) =>
      name.startsWith("folder") ? [name, `${name}-open`] : [name],
    );
    const jetbrains = ALL_TYPES.map(({ jetbrains: name }) => name).filter((name) => !name.includes("#"));
    const plain = (set: string) => new Set(filesOf(set).map((name) => name.replace(/_(dark|light)$/, "")));
    expect(plain("material")).toEqual(new Set(material));
    expect(plain("jetbrains")).toEqual(new Set([...jetbrains, "folderOpened"]));
  });

  it("run nothing and load nothing", () => {
    for (const set of ["jetbrains", "material"]) {
      for (const name of filesOf(set)) {
        const text = readFileSync(join(ICONS, set, `${name}.svg`), "utf8");
        expect(text, name).not.toMatch(/<script|<foreignObject|<image|\son\w+=|href=["'](?!#)/i);
      }
    }
  });
});
