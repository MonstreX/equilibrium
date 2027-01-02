import { expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, THEMES } from "../../src/shared/defaults";

const matchMedia = () => ({ matches: true, addEventListener: () => undefined });
vi.stubGlobal("window", { ade: { invoke: vi.fn(), on: () => undefined }, matchMedia });
const { closedIn, diagramPage, isDiagram, mixed } = await import("../../src/renderer/chat/diagram-page");

const page = (code: string, large = false) =>
  diagramPage(closedIn("library('</script>')"), code, THEMES[0], DEFAULT_SETTINGS, large);
const scripts = (html: string) => html.match(/<script>[\s\S]*?<\/script>/g) ?? [];

it("knows a diagram by the language of its block", () => {
  expect(["mermaid", "Mermaid", "ts", undefined].map(isDiagram)).toEqual([true, true, false, false]);
});

it("lets nothing of the code out of the script that draws it", () => {
  const html = page('flowchart TD\n  A["</script><script>alert(1)</script><!-- <script>"] --> B');
  // That of the library and that which draws.
  expect(scripts(html)).toHaveLength(2);
  expect(html).not.toContain("<script>alert");
  expect(html).not.toContain("<!-- ");
  expect(html).toContain("<\\/script>')</script>");
  expect(html).toContain('"securityLevel":"strict"');
});

it("gives the library the colours of every theme as plain numbers", () => {
  expect(mixed("#ffffff", "#000000", 0.5)).toBe("#808080");
  expect(mixed("#4d8ee8", "#1e2229", 1)).toBe("#4d8ee8");
  for (const theme of THEMES) {
    const html = diagramPage("", "x", theme, DEFAULT_SETTINGS, false);
    const variables = /"themeVariables":\{([^}]*)\}/.exec(html)?.[1] ?? "";
    const colours = [...variables.matchAll(/"#[^"]*"/g)].map(([colour]) => colour);
    expect(colours.length).toBeGreaterThan(14);
    for (const colour of colours) expect(colour).toMatch(/^"#[\da-f]{6}"$/i);
  }
});
