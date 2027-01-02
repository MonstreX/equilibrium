import type { GraphRow } from "@shared/commit-graph";

/** More lanes would leave no room for the words: the others are drawn in the last one. */
const LANES = 8;
const COLORS = 6;
/** The measures of the drawing; its size on the screen is that of the row. */
const STEP = 12;
const HEIGHT = 40;
const MIDDLE = HEIGHT / 2;

const shown = (lane: number) => Math.min(lane, LANES - 1);
const x = (lane: number) => shown(lane) * STEP + STEP / 2;
const color = (lane: number) => `graph__lane--${shown(lane) % COLORS}`;

function curve(from: number, top: number, to: number, bottom: number): string {
  const half = (top + bottom) / 2;
  return `M${x(from)} ${top}C${x(from)} ${half} ${x(to)} ${half} ${x(to)} ${bottom}`;
}

const ENDS = { upper: [0, MIDDLE], lower: [MIDDLE, HEIGHT], whole: [0, HEIGHT] } as const;

/** The lines of the branches beside one commit. In the results of a search there are none, only the dot. */
export function Graph({ row }: { row: GraphRow | undefined }) {
  const { lane, width, lines } = row ?? { lane: 0, width: 1, lines: [] };
  const size = Math.min(width, LANES) * STEP;
  return (
    <svg className="graph" viewBox={`0 0 ${size} ${HEIGHT}`} aria-hidden="true">
      {lines.map(({ from, to, part }) => {
        const [top, bottom] = ENDS[part];
        return (
          <path
            key={`${part} ${from} ${to}`}
            className={color(part === "lower" ? to : from)}
            d={curve(from, top, to, bottom)}
          />
        );
      })}
      <circle className={color(lane)} cx={x(lane)} cy={MIDDLE} r="4" />
    </svg>
  );
}
