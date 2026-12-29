/** Red, green and blue from 0 to 1. */
export type Color = [number, number, number];

const linear = (part: number) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
const gamma = (part: number) => (part <= 0.0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - 0.055);
const times = (rows: Color[], [a, b, c]: Color) => rows.map(([x, y, z]) => a * x + b * y + c * z) as Color;
const each = (color: Color, change: (part: number, at: number) => number) => color.map(change) as Color;

export const readColor = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as Color;

/** As WCAG counts it: from 1 to 21. */
export function contrast(one: Color, other: Color): number {
  const [low, high] = [one, other]
    .map((color) => times([[0.2126, 0.7152, 0.0722]], each(color, linear))[0])
    .sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

/** A colour that lets the one behind it through. */
export const over = (color: Color, behind: Color, share: number) =>
  each(color, (part, at) => part * share + behind[at] * (1 - share));

const toCone: Color[] = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
const toLab: Color[] = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const fromLab: Color[] = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
];
const fromCone: Color[] = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
];
const lab = (color: Color) => times(toLab, each(times(toCone, each(color, linear)), Math.cbrt));

/** `color-mix(in oklab, …)` */
export const mix = (color: Color, other: Color, share: number) =>
  each(
    times(
      fromCone,
      each(times(fromLab, over(lab(color), lab(other), share)), (part) => part ** 3),
    ),
    gamma,
  );
