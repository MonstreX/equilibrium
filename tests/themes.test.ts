import { describe, expect, it } from "vitest";
import { findTheme, THEMES } from "../src/shared/defaults";
import { isDark, readTheme, recoloured, restored, themeText, withoutTheme, withTheme } from "../src/shared/themes";

const [graphite, , paper] = THEMES;
const settingsWith = (theme: string, customThemes = [graphite]) =>
  ({ theme, customThemes }) as unknown as Parameters<typeof findTheme>[0];

it("knows the dark themes by their background", () => {
  for (const { colors, dark } of THEMES) expect(isDark(colors.background)).toBe(dark);
});

describe("an own theme", () => {
  it("is made by the first change of a built-in one, which stays as it is", () => {
    const before = structuredClone(THEMES);
    const copy = recoloured(graphite, { accent: "#ff0000" }, [], "own");
    expect(copy).toMatchObject({ id: "own", name: "Graphite (custom)", basedOn: "graphite", dark: true });
    expect(copy.colors).toEqual({ ...graphite.colors, accent: "#ff0000" });
    expect(THEMES).toEqual(before);
    expect(findTheme(settingsWith("own", [copy]), false)).toBe(copy);
  });

  it("is changed itself by the next one", () => {
    const copy = recoloured(graphite, { accent: "#ff0000" }, [], "own");
    const again = recoloured(copy, { text: "#eeeeee" }, [copy], "other");
    expect(again).toMatchObject({ id: "own", name: copy.name });
    expect(withTheme([copy], again)).toEqual([again]);
  });

  it("gets a name of its own", () => {
    const first = recoloured(graphite, {}, [], "1");
    expect(recoloured(graphite, {}, [first], "2").name).toBe("Graphite (custom) 2");
  });

  it("follows its background with the colours of code", () => {
    const light = recoloured(graphite, { background: "#ffffff" }, [], "own");
    expect(light).toMatchObject({ dark: false, syntax: paper.syntax });
  });

  it("goes back to the original colours and keeps its name", () => {
    const copy = { ...recoloured(graphite, { background: "#ffffff" }, [], "own"), name: "Моя" };
    expect(restored(copy)).toEqual({ ...graphite, id: "own", name: "Моя", basedOn: "graphite" });
    expect(restored({ ...copy, basedOn: undefined })).toBeNull();
  });

  it("leaves its place to the original when it is removed", () => {
    const copy = recoloured(paper, { accent: "#ff0000" }, [], "own");
    expect(withoutTheme([copy], copy)).toEqual({ customThemes: [], theme: "paper" });
    expect(withoutTheme([copy], { ...copy, basedOn: undefined }).theme).toBe("graphite");
  });
});

describe("a theme file", () => {
  const copy = recoloured(paper, { accent: "#FF0000" }, [], "own");
  const change = (patch: object) => JSON.stringify({ ...JSON.parse(themeText(copy)), ...patch });

  it("brings the theme to another computer", () => {
    expect(readTheme(themeText(copy), [], "new")).toEqual({ ...copy, id: "new" });
    expect(readTheme(`\uFEFF${themeText(copy)}`, [copy], "new").name).toBe(`${copy.name} 2`);
  });

  it("may have no name and no known original", () => {
    const theme = readTheme(change({ name: " ", basedOn: "unknown", more: 1 }), [], "new");
    expect(theme).toEqual({
      id: "new",
      name: "Theme from a file",
      dark: false,
      syntax: paper.syntax,
      colors: copy.colors,
    });
  });

  it.each([
    ["text", "hello", "JSON"],
    ["a list", "[]", "not a theme file"],
    ["nothing", "null", "not a theme file"],
    ["no colours", change({ colors: undefined }), "colors"],
    ["a wrong colour", change({ colors: { ...copy.colors, text: "url(x)", cursor: 1 } }), "text, cursor"],
    ["too few colours", change({ colors: { ...copy.colors, ansi: ["#000000"] } }), "ansi"],
    ["a wrong colour of the terminal", change({ colors: { ...copy.colors, ansi: Array(16).fill("red") } }), "ansi"],
  ])("is refused with a reason: %s", (_, text, reason) => {
    expect(() => readTheme(text, [], "new")).toThrow(reason);
  });
});
