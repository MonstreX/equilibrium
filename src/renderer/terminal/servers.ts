import type { ILink, Terminal } from "@xterm/xterm";
import { openWeb } from "../browser/links";
import { readRow } from "./files";

export interface ServerName {
  url: string;
  /** Place in the text, the end is not included. */
  start: number;
  end: number;
}

/** `localhost:3000/path`. An address with `http://` before it is found by the add-on for links. */
const SERVER =
  /(?<![\w./:@\\-])(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):\d{2,5}(?![\w-]|\.\w)(?:[/?#][^\s"'`<>|]*)?/gi;

/** The local servers a line names without a scheme, as many programs do when they start. */
export function serverNames(text: string): ServerName[] {
  return [...text.matchAll(SERVER)].map(({ 0: found, index }) => {
    const name = found.replace(/[.,;:!?)\]}]+$/, "");
    return { url: `http://${name}`, start: index, end: index + name.length };
  });
}

/** Makes these names open the page. */
export function linkServers(terminal: Terminal, projectId: string): void {
  terminal.registerLinkProvider({
    provideLinks(row, answer) {
      const { text, places, from, to } = readRow(terminal, row - 1);
      const names = serverNames(text).filter(({ start, end }) => start < to && end > from);
      const links = names.map(
        ({ url, start, end }): ILink => ({
          range: { start: places[start], end: places[end - 1] },
          text: text.slice(start, end),
          activate: () => openWeb(url, projectId),
        }),
      );
      answer(links.length > 0 ? links : undefined);
    },
  });
}
