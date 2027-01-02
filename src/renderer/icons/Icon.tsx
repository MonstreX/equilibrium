/** Signs of actions, drawn with lines in the colour of the text around them, on a field of 24 by 24. */
const SIGNS = {
  account: "M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4",
  archive: "M3.500 5h17v4h-17zM5 9v10.500h14V9M10 13h4",
  arrow: "M5 19L18.500 5.500M9.500 5.500h9v9",
  back: "M20 12H5M11 6l-6 6 6 6",
  branch:
    "M7 8.500v7M7 3.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M7 15.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M17 5.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M17 10.500c0 3.500-4.500 3.500-7.700 6",
  camera: "M4 7.500h4l1.500-2.500h5L16 7.500h4v11.500H4zM12 9.500a3.500 3.500 0 1 0 0 7a3.500 3.500 0 1 0 0-7",
  chat: "M4 5h16v11h-9l-4.5 4v-4H4z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  clock: "M12 3.500a8.500 8.500 0 1 0 0 17a8.500 8.500 0 1 0 0-17M12 7.500V12.500l3 2",
  close: "M6.5 6.5l11 11M17.5 6.5l-11 11",
  cloud: "M7 18.500h10a4 4 0 0 0 .500-8a5.500 5.500 0 0 0-10.700-1A4.500 4.500 0 0 0 7 18.500z",
  code: "M8.5 7l-5 5 5 5M15.5 7l5 5-5 5",
  command: "M3.500 5h17v14h-17zM7 9.500l3 2.500-3 2.500M12.500 15h4",
  copy: "M9 9h11v11H9zM5.5 15H4V4h11v1.5",
  down: "M12 5v14M6 13l6 6 6-6",
  download: "M12 3.500v11M7 10l5 5 5-5M4 15.500v4.500h16v-4.500",
  edit: "M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5",
  enlarge: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  external: "M13.5 4H20v6.500M20 4l-9 9M18 14v6H4V6h6",
  eye: "M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6",
  file: "M6 3h8l5 5v13H6zM14 3v5h5",
  folder: "M3.500 5.500h6l2.500 3h8.500v10.500h-17z",
  fold: "M12 3v6M9 6.500l3 3 3-3M4 12h16M12 21v-6M9 17.500l3-3 3 3",
  folderPlus: "M3.500 5.500h6l2.500 3h8.500v10.500h-17zM12 11v5.500M9.200 13.750h5.600",
  forward: "M4 12h15M13 6l6 6-6 6",
  frame: "M4 6h16v12H4z",
  globe:
    "M12 3.500a8.500 8.500 0 1 0 0 17a8.500 8.500 0 1 0 0-17M3.500 12h17M12 3.500c-5 5-5 12 0 17M12 3.500c5 5 5 12 0 17",
  info: "M12 3.500a8.500 8.500 0 1 0 0 17a8.500 8.500 0 1 0 0-17M12 11v5.500M12 7.700h.01",
  letter: "M5.500 7.500v-2.500h13v2.500M12 5v14M9.500 19h5",
  linux:
    "M12 3c-2.300 0-3.500 1.700-3.500 4 0 2.500-.500 3.500-1.700 5.300C5.300 14.700 5 17 6 19.500h12c1-2.500.700-4.800-.800-7.200C16 10.500 15.500 9.500 15.500 7c0-2.300-1.200-4-3.500-4M10.700 7h.01M13.300 7h.01M10.500 9.700l1.500 1.300 1.500-1.300M4 20.500l3-3.500 3 3.500zM20 20.500L17 17l-3 3.500z",
  more: "M5.500 12h.01M12 12h.01M18.500 12h.01",
  number: "M12 3.500a8.500 8.500 0 1 0 0 17a8.500 8.500 0 1 0 0-17M10 9.500l2.300-1.500v8",
  oneColumn: "M4 5h16v14H4zM8 10h8M8 14h8",
  panelNarrow: "M4 5h16v14H4zM9.5 5v14M16.5 9.5L14 12l2.5 2.5",
  panelWide: "M4 5h16v14H4zM9.5 5v14M14 9.5l2.5 2.5-2.5 2.5",
  pick: "M12 5.500a6.500 6.500 0 1 0 0 13a6.500 6.500 0 1 0 0-13M12 2.500v5.500M12 16v5.500M2.500 12H8M16 12h5.500",
  pause: "M8.500 6v12M15.500 6v12",
  play: "M7.500 5l11 7-11 7z",
  plus: "M12 5v14M5 12h14",
  powershell: "M7 5h14l-4 14H3zM9 9l3 3-4 3M13 15h3",
  projects: "M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z",
  pull: "M6.500 8.500v7M6.500 3.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M6.500 15.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M17.500 15.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 1 0 0-5M17.500 15.500V9a3 3 0 0 0-3-3H12M14.500 3L11.500 6l3 3",
  queue: "M4 6h16M4 11.500h16M4 17h7M17.500 14v6M14.500 17h6",
  quote: "M9.500 7C6 8 4.500 10 4.500 13v4.500h5.500V12H7M19 7c-3.500 1-5 3-5 6v4.500h5.500V12h-3",
  redo: "M15.500 5l4 4-4 4M19.500 9H10a5 5 0 0 0 0 10h5",
  refresh: "M19.500 12a7.500 7.500 0 1 1-2.200-5.300M19.500 3.500v4.500H15",
  save: "M4.500 4.500h12l3 3v12h-15zM8 4.500v5h7v-5M8 19.500v-6h8v6",
  search: "M10.500 4a6.500 6.500 0 1 0 0 13a6.500 6.500 0 1 0 0-13M15.200 15.200l5.300 5.300",
  server: "M4 4.500h16v6H4zM4 13.500h16v6H4zM7.500 7.500h.01M7.500 16.500h.01",
  settings:
    "M9.8 3h4.400l.2 2.500.5.2 1.900-1.700 3.200 3.200-1.700 1.900.2.5 2.500.2v4.400l-2.500.2-.2.5 1.700 1.900-3.200 3.200-1.900-1.700-.5.2-.2 2.500H9.800l-.2-2.500-.5-.2L7.200 20 4 16.800l1.700-1.900-.2-.5L3 14.200V9.800l2.500-.2.2-.5L4 7.200 7.200 4l1.900 1.700.5-.2zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6",
  splitDown: "M4 5h16v14H4zM4 12h16",
  spark:
    "M11 5c.800 4.700 3.300 7.200 8 8c-4.700 .800-7.200 3.300-8 8c-.800-4.700-3.300-7.200-8-8c4.700-.800 7.200-3.300 8-8zM19 3v5M16.500 5.500h5",
  stop: "M7 7h10v10H7z",
  terminal: "M4 6l6 6-6 6M13 18h7",
  trash: "M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500",
  twoColumns: "M4 5h16v14H4zM12 5v14",
  undo: "M8.500 5l-4 4 4 4M4.500 9H14a5 5 0 0 1 0 10H9",
  up: "M12 19V5M6 11l6-6 6 6",
  windows: "M4 6l7-1v6.500H4zM13 4.700L20 3.700v7.800h-7zM4 13.500h7V20l-7-1zM13 13.500h7v7.800l-7-1z",
} as const;

export type IconName = keyof typeof SIGNS;

/** The same drawing for a place that React does not draw. */
export function drawIcon(name: IconName): SVGElement {
  const space = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(space, "svg");
  icon.setAttribute("class", `icon icon--${name}`);
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(space, "path");
  path.setAttribute("d", SIGNS[name]);
  icon.append(path);
  return icon;
}

/** Only the drawing. What it means has to be said by the thing it stands in. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`icon icon--${name}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d={SIGNS[name]} />
    </svg>
  );
}
