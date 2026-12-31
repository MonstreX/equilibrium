import type { AppState } from "@shared/types";

/**
 * What the user has typed for a server and what has not arrived there. It stays on this computer, also for the next
 * window, until it has arrived or its tab is gone.
 */
type Place = `unsent:${string}:${string}` | `doubt:${string}`;
const PLACES = /^(unsent|doubt):/;

interface Kept {
  server: string;
  content: unknown;
}

function read(place: string): Kept | undefined {
  const text = window.localStorage.getItem(place);
  return text === null ? undefined : JSON.parse(text);
}

export function keepHere(place: Place, server: string, content: unknown): void {
  window.localStorage.setItem(place, JSON.stringify({ server, content } satisfies Kept));
}

export const keptHere = (place: Place): unknown => read(place)?.content;

export const dropHere = (place: Place): void => window.localStorage.removeItem(place);

/** The end of a tab or of its server may have come while no window was open. */
export function dropForgotten({ tabs, settings, away = [], parted = [] }: AppState): void {
  const { localStorage } = window;
  const servers = new Set(settings.machines.map(({ id }) => id));
  const open = new Set(tabs.map(({ id }) => id));
  // Of a server that is out of reach nobody knows which tabs it has.
  const unknown = new Set([...away, ...parted]);
  const places = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? "");
  for (const place of places.filter((one) => PLACES.test(one))) {
    const server = read(place)?.server ?? "";
    const tabId = place.slice(place.lastIndexOf(":") + 1);
    if (!servers.has(server) || !(unknown.has(server) || open.has(tabId))) localStorage.removeItem(place);
  }
}
