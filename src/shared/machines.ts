import { isServer, serverOf } from "./env";
import type { EnvId, Project } from "./types";

/** How `ssh` proves who the user is. `auto`: with everything it has, and then it asks. */
export type Login = "auto" | "key" | "password";
export const LOGINS: readonly Login[] = ["auto", "key", "password"];

/** A server with Linux that the app reaches over SSH and where it has a core of its own (ADR-0015). */
export interface Machine {
  id: string;
  name: string;
  /** What the user has typed, see `readAddress`. */
  address: string;
  login: Login;
  /** With `key`: the file on this computer. */
  keyFile?: string;
}

/** Those of this computer. Of the others its core knows only the looks. */
export const ownProjects = <T extends { env: EnvId }>(projects: T[]): T[] =>
  projects.filter(({ env }) => !isServer(env));

/** Those on the same computer as this environment: the work of a conversation can only go to one of them. */
export const projectsBeside = <T extends { env: EnvId }>(projects: T[], env: EnvId): T[] =>
  projects.filter((one) => serverOf(one.env) === serverOf(env));

/** What can be wanted of a project also without a connection to its server: out of the list, put aside, or back from there. */
export type ProjectWish = "remove" | "rest" | "return";

/** What the user can change of the looks of a project, and its commands. */
export type ProjectLooks = Partial<Pick<Project, "name" | "color" | "icon" | "commands" | "allowedSites">>;

/** What is wanted of one project of a server, all of it together. */
export interface Wished {
  server: string;
  wish?: ProjectWish;
  looks?: ProjectLooks;
}

/** `project`: as its server has told it last, if it is there. */
export function isFulfilled(wish: ProjectWish, project: Pick<Project, "inactive"> | undefined): boolean {
  return !project || (wish !== "remove" && (project.inactive ?? false) === (wish === "rest"));
}

export type MachineStage =
  | "off"
  | "connecting"
  | "installing"
  | "online"
  /** The core of another version of the app still works there. It is not ended without a word of the user. */
  | "busy"
  /** The connection is gone; the app tries again by itself. */
  | "waiting"
  /** Another window has taken over the core there. */
  | "taken"
  | "failed";

/** What happens one after the other until a server is connected. What is there already is passed at once. */
export const MACHINE_STEPS = ["login", "load", "copy", "start"] as const;

export interface MachineProgress {
  step: (typeof MACHINE_STEPS)[number];
  /** Bytes, where they are counted, and how many there are if that is known. */
  done?: number;
  all?: number;
}

export interface MachineState {
  id: string;
  stage: MachineStage;
  /** Only while it is being connected. */
  progress?: MachineProgress;
  /** Why it is not connected. */
  problem?: string;
  noPages?: NoPages;
}

/** Why the browser reaches nothing on a server that is connected: its settings forbid it, or no port was free here. */
export type NoPages = "forbidden" | "port";

/** What `ssh` wants to know from the user. The answer is passed on and never stored. */
export interface MachineQuestion {
  id: string;
  machineId: string;
  text: string;
  /**
   * `secret`: a password or the phrase of a key; `confirm`: yes or no, as for a server that is not known yet; `notice`:
   * nothing to answer, such as a key of hardware that has to be touched.
   */
  kind: "secret" | "confirm" | "notice";
}

/** Where `ssh` goes. */
export interface Target {
  host: string;
  user?: string;
  port?: number;
  keyFile?: string;
}

export type Address =
  | { target: Target }
  /** An option of `ssh` that is not taken over. */
  | { option: string }
  | { isWrong: true };

/** Nothing here may begin with a dash: `ssh` would take it for an option, and some of its options start programs. */
const PLACE = /^(?:([\w.][\w.\\+-]*)@)?([\w][\w.-]*|\[[\da-f:.]+(?:%\w+)?\])(?::(\d{1,5}))?$/i;
const USER = /^[\w.][\w.\\+-]*$/;

function portOf(text: string | undefined): number | undefined {
  const port = Number(text);
  return /^\d{1,5}$/.test(text ?? "") && port >= 1 && port <= 65_535 ? port : undefined;
}

function placeOf(text: string): Target | null {
  const parts = PLACE.exec(text);
  if (!parts) return null;
  const [, user, host = "", port] = parts;
  if (port !== undefined && portOf(port) === undefined) return null;
  return {
    host: host.replace(/^\[|\]$/g, ""),
    ...(user === undefined ? {} : { user }),
    ...(port === undefined ? {} : { port: portOf(port) }),
  };
}

/** The words of a command, with quotes around those that have spaces. A backslash is one: paths of Windows have them. */
const wordsOf = (command: string): string[] =>
  [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(([, double, single, bare]) => double ?? single ?? bare ?? "");

/** The options of `ssh` that are taken over, each with what its value means; `null`: it cannot have this value. */
const OPTIONS: Record<string, ((value: string) => Partial<Target> | null) | undefined> = {
  "-p": (value) => {
    const port = portOf(value);
    return port === undefined ? null : { port };
  },
  "-i": (keyFile) => (keyFile ? { keyFile } : null),
  "-l": (user) => (USER.test(user) ? { user } : null),
};

/** The options may stand before and after the server, also written together with their value: `-p2222`. */
function readCommand(words: string[]): Address {
  const left = [...words];
  const places: string[] = [];
  let options: Partial<Target> = {};
  for (let word = left.shift(); word !== undefined; word = left.shift()) {
    if (!word.startsWith("-")) {
      places.push(word);
      continue;
    }
    const read = OPTIONS[word.slice(0, 2)];
    if (!read) return { option: word };
    const option = read(word.slice(2) || (left.shift() ?? ""));
    if (!option) return { isWrong: true };
    options = { ...options, ...option };
  }
  // What follows the server is a command to be run there, which has no meaning here.
  const place = places.length === 1 ? placeOf(places[0]) : null;
  return place ? { target: { ...place, ...options } } : { isWrong: true };
}

/**
 * What the user has typed: a name from `~/.ssh/config`, `user@host`, `user@host:port`, or the command they use in a
 * terminal, such as `ssh -p 2222 -i ~/.ssh/key user@host`.
 */
export function readAddress(address: string): Address {
  const text = address.trim();
  const words = wordsOf(text);
  if (/^ssh(?:\.exe)?$/i.test(words[0] ?? "") && words.length > 1) return readCommand(words.slice(1));
  const target = placeOf(text);
  if (target) return { target };
  return text.startsWith("-") ? readCommand(words) : { isWrong: true };
}

/** Where to go for this server and with which key, or `null` if its address is none. */
export function targetOf({ address, login, keyFile }: Pick<Machine, "address" | "login" | "keyFile">): Target | null {
  const read = readAddress(address);
  if (!("target" in read)) return null;
  const { keyFile: named, ...place } = read.target;
  const file = login === "key" ? (keyFile ?? named) : login === "auto" ? named : undefined;
  return { ...place, ...(file === undefined ? {} : { keyFile: file }) };
}
