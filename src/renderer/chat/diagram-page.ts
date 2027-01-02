import type { Theme } from "@shared/types";
import { pageIn } from "./page-style";

/** More would hold up even a process of its own; the library itself refuses it, too. */
export const MOST_SIGNS = 50_000;

/** The language of a block of code that is drawn. */
export const isDiagram = (language: string | undefined): boolean => language?.toLowerCase() === "mermaid";

const partsOf = (colour: string): number[] =>
  [1, 3, 5].map((from) => Number.parseInt(colour.slice(from, from + 2), 16));

/** `share` of the first colour, the rest of the second one. The library reckons with colours and knows no `color-mix`. */
export function mixed(first: string, second: string, share: number): string {
  const [own, other] = [partsOf(first), partsOf(second)];
  const both = own.map((part, index) => Math.round(part * share + other[index] * (1 - share)));
  return `#${both.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
}

/** The library makes the rest out of these: lines, other shapes, the colours of several parts. */
function coloursOf({ dark, colors }: Pick<Theme, "dark" | "colors">): Record<string, string | boolean> {
  const { background, surface, text, accent, ansi } = colors;
  const box = mixed(accent, background, dark ? 0.22 : 0.12);
  return {
    ...{ darkMode: dark, background, textColor: text, lineColor: mixed(text, background, 0.7) },
    ...{ primaryColor: box, primaryTextColor: text, primaryBorderColor: accent },
    ...{ secondaryColor: mixed(ansi[2], background, 0.22), secondaryTextColor: text, secondaryBorderColor: ansi[2] },
    ...{ tertiaryColor: surface, tertiaryTextColor: text, tertiaryBorderColor: mixed(text, background, 0.35) },
    ...{ noteBkgColor: mixed(ansi[3], background, 0.25), noteTextColor: text, noteBorderColor: ansi[3] },
    ...{ edgeLabelBackground: background, titleColor: text },
  };
}

/** A script that stays one inside of a page. The library is long, so this is done only once. */
export const closedIn = (script: string): string => script.replaceAll("</script", "<\\/script");

/** Nothing in it can end the script or begin another one. */
const inScript = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

/**
 * The page that draws a diagram in the closed frame. It calls out when there is something to measure; the preload script of
 * the frame hears that and measures. `library`: as `closedIn` gives it. `large`: the drawing takes the whole frame.
 */
export function diagramPage(
  library: string,
  code: string,
  theme: Parameters<typeof pageIn>[1],
  settings: Parameters<typeof pageIn>[2],
  large: boolean,
): string {
  const options = {
    ...{ startOnLoad: false, suppressErrorRendering: true, securityLevel: "strict", maxTextSize: MOST_SIGNS },
    ...{ htmlLabels: false, flowchart: { htmlLabels: false } },
    ...{ theme: "base", themeVariables: coloursOf(theme), fontFamily: "inherit" },
  };
  // The frame becomes as high as the drawing. A scroll bar until then would take some of the width, and so of the height.
  const size = large
    ? "#drawing svg{display:block;max-width:none!important;width:100%;height:calc(100vh - 24px)}"
    : "html{overflow:hidden}#drawing svg{display:block;max-height:1900px}";
  // The preload script listens only after the page has been written, so the page waits a little before it calls.
  const draw = `
    const tell = (name) => setTimeout(() => dispatchEvent(new Event(name)), 20);
    (async () => {
      try {
        mermaid.initialize(${inScript(options)});
        const drawing = document.getElementById("drawing");
        drawing.textContent = ${inScript(code)};
        await mermaid.run({ nodes: [drawing] });
        // Below the edge of the view nothing is painted in a frame, and until then no observer says a word.
        tell("drawn");
        new ResizeObserver(() => tell("drawn")).observe(document.documentElement);
      } catch {
        tell("undrawn");
      }
    })();`;
  const body = `<style>#drawing:not([data-processed]){visibility:hidden}${size}</style><div id="drawing"></div><script>${library}</script>`;
  return pageIn(`${body}<script>${draw}</script>`, theme, settings);
}
