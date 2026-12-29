/** The pictures of folders that JetBrains does not have, made of its plain folder. */

const ICONS = "../../../resources/icons/jetbrains";
const PLAIN = import.meta.glob<string>("../../../resources/icons/jetbrains/folder*.svg", {
  eager: true,
  import: "default",
  query: "?raw",
});

interface Colors {
  fill: string;
  line: string;
}
/** The colours of the closed folders of JetBrains. */
const COLORS: Record<string, { light: Colors; dark: Colors }> = {
  sourceRoot: { light: { fill: "#E7EFFD", line: "#3574F0" }, dark: { fill: "#25324D", line: "#548AF7" } },
  testRoot: { light: { fill: "#F2FCF3", line: "#208A3C" }, dark: { fill: "#253627", line: "#57965C" } },
  excludeRoot: { light: { fill: "#FCE9D9", line: "#F28C35" }, dark: { fill: "#45322B", line: "#C77D55" } },
};
const RESOURCES = { light: "#E66D17", dark: "#F2C55C" };
const GREY = { light: "#6C707E", dark: "#CED0D6" };

const asAddress = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
const plain = (open: boolean, dark: boolean) =>
  PLAIN[`${ICONS}/folder${open ? "Opened" : ""}${dark ? "_dark" : ""}.svg`] ?? "";

/** Puts a mark into the lower right corner and leaves room around it. */
function marked(svg: string, mark: string): string {
  const [start, end] = [svg.indexOf("<path"), svg.lastIndexOf("</svg>")];
  const room = `<mask id="room"><path d="M0 0H16V16H0Z" fill="#fff"/><path d="M8 9H16V16H8Z" fill="#000"/></mask>`;
  return `${svg.slice(0, start)}${room}<g mask="url(#room)">${svg.slice(start, end)}</g>${mark}</svg>`;
}
const lines = (color: string) =>
  [10, 12, 14].map((y) => `<rect x="9" y="${y}" width="7" height="1" rx="0.5" fill="${color}"/>`).join("");
const tick = (color: string) =>
  `<path d="M9.5 12.5L11.7 14.7L15.3 10.3" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`;

/** An open folder in the colours of the closed one. JetBrains has only a grey one. */
export function openFolder(kind: string, dark: boolean): string {
  const [svg, theme] = [plain(true, dark), dark ? "dark" : "light"] as const;
  const colors = COLORS[kind]?.[theme];
  if (colors) {
    const filled = svg.replace(/fill="#\w+"/g, `fill="${colors.fill}"`);
    return asAddress(filled.replace(/stroke="#\w+"/g, `stroke="${colors.line}"`));
  }
  return asAddress(kind === "resourcesRoot" ? marked(svg, lines(RESOURCES[theme])) : svg);
}

/** Without colours the kinds differ by their form: filled, with a tick, with a broken outline, with lines. */
export function greyFolder(kind: string, open: boolean, dark: boolean): string {
  const [svg, line] = [plain(open, dark), dark ? GREY.dark : GREY.light];
  if (kind === "testRoot") return asAddress(marked(svg, tick(line)));
  if (kind === "resourcesRoot") return asAddress(marked(svg, lines(line)));
  if (kind === "excludeRoot")
    return asAddress(svg.replace(/fill="#\w+"/g, "").replace(/stroke="#\w+"/g, '$& stroke-dasharray="2 1.6"'));
  if (kind !== "sourceRoot") return asAddress(svg);
  // The front of an open folder is a line of its own: on the filled one it needs the lighter grey.
  const [, inside = ""] = /fill="(#\w+)"/.exec(svg) ?? [];
  const front = svg.replace(/(<path d="[^"]+") stroke="#\w+"/, `$1 stroke="${inside}"`);
  return asAddress(front.replace(/fill="#\w+"/g, `fill="${line}"`));
}
