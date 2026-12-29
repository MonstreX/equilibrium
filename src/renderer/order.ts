/** `ids` with `dragged` moved to the place of `target`. */
export function moveTo(ids: string[], dragged: string, target: string): string[] {
  const from = ids.indexOf(dragged);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0) return ids;
  const result = ids.filter((id) => id !== dragged);
  result.splice(to, 0, dragged);
  return result;
}

/** Where an element of a list lies along its axis. */
export interface Place {
  start: number;
  size: number;
}

const endOf = ({ start, size }: Place) => start + size;

/** How far the element may really move: it stays within its list, however far the pointer goes, and from `first` on. */
export function allowedMove(places: Place[], from: number, move: number, first = 0): number {
  const own = places[from];
  const least = places[first].start - own.start;
  const most = endOf(places[places.length - 1]) - endOf(own);
  return Math.min(most, Math.max(least, move));
}

/** The place an element moved this far takes: it passes a neighbour when its edge reaches the middle of that one. */
export function placeAfter(places: Place[], from: number, move: number): number {
  const own = places[from];
  const middle = ({ start, size }: Place) => start + size / 2;
  if (move > 0) return places.findLastIndex((place, index) => index <= from || endOf(own) + move >= middle(place));
  return places.findIndex((place, index) => index >= from || own.start + move <= middle(place));
}

/** How far every element has to go if the one at `from` takes the place `to`. */
export function movesFor(places: Place[], from: number, to: number): number[] {
  const own = places[from];
  const gap = places.length > 1 ? places[1].start - endOf(places[0]) : 0;
  return places.map((_place, index) => {
    if (index === from) return to > from ? endOf(places[to]) - endOf(own) : places[to].start - own.start;
    if (index > from && index <= to) return -(own.size + gap);
    if (index < from && index >= to) return own.size + gap;
    return 0;
  });
}

/**
 * The place, from `first` on, that lies nearest to where the element is held. For lists with rows of different kinds:
 * the edge of a high element would pass several low rows before the pointer gets there.
 */
export function nearestPlace(places: Place[], from: number, move: number, first: number): number {
  const far = places.map((_place, to) => Math.abs(movesFor(places, from, to)[from] - move));
  return far.indexOf(Math.min(...far.slice(first)), first);
}
