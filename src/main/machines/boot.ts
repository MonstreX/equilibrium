import { readFile } from "node:fs/promises";
import type { MachineProgress } from "@shared/machines";
import { t } from "@shared/texts";
import type { Connection } from "../env/ssh";

/** Node.js for the machines; it needs the same glibc as `node-pty`. The checksums are those of nodejs.org. */
export const NODE = {
  version: "v24.24.0",
  libc: [2, 28],
  sums: {
    x64: "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
    arm64: "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
  },
} as const;
export type Cpu = keyof typeof NODE.sums;

const CPUS: Record<string, Cpu> = { x86_64: "x64", aarch64: "arm64", arm64: "arm64" };
const MARK = "equilibrium-machine";
/** What the files of the login shell may print before the first line of ours. */
const MOST_NOISE = 1_000_000;
/** So much is given to `ssh` at once: small enough to show how far it is. */
const PART = 256 * 1024;

export interface Boot {
  /** Tells one build of the core from another. */
  build: string;
  /** Folder of the app below the home folder there. */
  folder: string;
  /** Name of the folder with the state in it. */
  data: string;
  language: string;
}

/**
 * One line for the login shell of the machine, whichever it is: there must be no apostrophe, no backslash, no
 * exclamation mark and no line break in the script. It says what the machine is and what it has already, reads what is missing, each
 * with its length before it, and becomes the relay.
 */
export function bootLine({ build, folder, data, language }: Boot): string {
  if (![build, folder, data, language].every((part) => /^[\w.-]+$/.test(part)))
    throw new Error("Wrong name of a folder");
  const script = [
    // Only for the installation: what the user makes there later is not private.
    "u=$(umask); umask 077",
    // The app looks for a reason in what the programs say, so they say it in English.
    "l=$LC_ALL; export LC_ALL=C",
    `d="$HOME/${folder}"; a="$d/app/${build}"; n="$d/node/${NODE.version}"`,
    'have() { [ -e "$1" ] && echo 1 || echo 0; }',
    'hn=$(have "$n/node"); ha=$(have "$a")',
    "libc=$(getconf GNU_LIBC_VERSION 2>/dev/null | tr -dc 0-9.)",
    `echo; echo "${MARK} os=$(uname -s) cpu=$(uname -m) libc=$libc node=$hn app=$ha"`,
    // The new folder takes its name only when it is whole. Another window may have been faster.
    'put() { to=$1; shift; read -r size || exit 1; mkdir -p "$(dirname "$to")" && t=$(mktemp -d "$d/new.XXXXXX") || exit 1',
    // `tar` may stop before the last bytes, which must not be taken for the next file.
    'if head -c "$size" | { tar -xzf - -C "$t" "$@"; s=$?; cat >/dev/null; exit $s; }; then mv -T "$t" "$to" 2>/dev/null; fi',
    'rm -rf "$t"; [ -d "$to" ] || exit 1; }',
    `[ $hn = 1 ] || put "$n" --strip-components=2 "node-${NODE.version}-linux-$(uname -m | sed "s/x86_64/x64/;s/aarch64/arm64/")/bin/node"`,
    '[ $ha = 1 ] || put "$a"',
    'umask $u; if [ -n "$l" ]; then LC_ALL=$l; else unset LC_ALL; fi',
    `exec "$n/node" "$a/out/main/relay.js" "$d/${data}" ${language}`,
  ];
  return `exec sh -c '${script.join("; ")}'`;
}

/** What the machine says about itself. */
interface Found {
  os: string;
  cpu: string;
  libc: string;
  hasNode: boolean;
  hasApp: boolean;
}

function read(line: string): Found {
  const facts = Object.fromEntries(line.split(" ").map((part) => part.split("=", 2)));
  const { os = "", cpu = "", libc = "", node, app } = facts;
  return { os, cpu, libc, hasNode: node === "1", hasApp: app === "1" };
}

/** Waits for the line with the mark. What follows it stays in the stream for the next reader. */
function firstLine({ stdout }: Connection): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let text = Buffer.alloc(0);
    const stop = () => {
      stdout.off("data", take);
      stdout.off("close", gone);
      stdout.pause();
    };
    const gone = () => {
      stop();
      resolve(null);
    };
    const take = (more: Buffer) => {
      text = Buffer.concat([text, more]);
      const start = text.indexOf(`\n${MARK} `);
      const end = start < 0 ? -1 : text.indexOf("\n", start + 1);
      if (end >= 0) {
        stop();
        stdout.unshift(text.subarray(end + 1));
        resolve(text.subarray(start + 1, end).toString());
      } else if (text.length > MOST_NOISE) {
        stop();
        reject(new Error(t().machines.noise));
      }
    };
    stdout.on("data", take);
    stdout.once("close", gone);
  });
}

function cpuOf({ os, cpu, libc }: Found): Cpu {
  const [major = 0, minor = 0] = libc.split(".").map(Number);
  const [needsMajor, needsMinor] = NODE.libc;
  const isNewEnough = major > needsMajor || (major === needsMajor && minor >= needsMinor);
  const known = CPUS[cpu];
  if (os === "Linux" && known && isNewEnough) return known;
  throw new Error(t().machines.unsupported([os, cpu, libc && `glibc ${libc}`].filter(Boolean).join(", ")));
}

/** A machine that has gone meanwhile is no failure here: the end of the connection tells why. */
async function send({ stdin }: Connection, data: Buffer, sent: (bytes: number) => void): Promise<void> {
  stdin.write(`${data.length}\n`);
  for (let at = 0; at < data.length && stdin.writable; at += PART) {
    const part = data.subarray(at, at + PART);
    await new Promise<void>((resolve) => stdin.write(part, () => resolve()));
    sent(part.length);
  }
}

/** All files as one way with one length. */
async function copy(connection: Connection, files: string[], steps: Steps): Promise<void> {
  // The user may have given up during the download.
  if (!connection.stdin.writable) return;
  const parts = await Promise.all(files.map((file) => readFile(file)));
  const all = parts.reduce((sum, { length }) => sum + length, 0);
  let done = 0;
  for (const part of parts) {
    await send(connection, part, (bytes) => {
      done += bytes;
      steps.at({ step: "copy", done, all });
    });
  }
}

/** How many bytes of a download have arrived, and how many it has if the other side tells. */
export type Loaded = (done: number, all?: number) => void;

export interface Files {
  /** The archive with Node.js, checked. */
  node(cpu: Cpu, loaded: Loaded): Promise<string>;
  /** The archive with the core. */
  app: string;
}

export interface Steps {
  /** The machine has said what it is. */
  spoken(): void;
  installing(): void;
  at(progress: MachineProgress): void;
}

/**
 * Prepares the machine at the other end of a connection that runs `bootLine`. Afterwards the relay speaks there.
 * Returns false if the connection has ended before that.
 */
export async function boot(connection: Connection, files: Files, steps: Steps): Promise<boolean> {
  const line = await firstLine(connection);
  if (line === null) return false;
  steps.spoken();
  const found = read(line);
  // Before anything is copied.
  const cpu = cpuOf(found);
  if (!found.hasNode || !found.hasApp) {
    steps.installing();
    const missing: string[] = [];
    if (!found.hasNode) missing.push(await files.node(cpu, (done, all) => steps.at({ step: "load", done, all })));
    if (!found.hasApp) missing.push(files.app);
    await copy(connection, missing, steps);
    if (!connection.stdin.writable) return false;
  }
  steps.at({ step: "start" });
  // Also if it has ended meanwhile: what it has said before that counts.
  return true;
}
