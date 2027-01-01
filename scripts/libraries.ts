// The packages of others: those the built code needs beside itself, and all whose licences have to be named.
import { cpSync, existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { OUTSIDE } from "./outside.ts";
import { ROOT } from "./platform.ts";

/** The folder of a package as the code in `from` finds it. */
function find(name: string, from: string): string | undefined {
  for (let folder = from; folder.startsWith(ROOT); folder = dirname(folder)) {
    const place = join(folder, "node_modules", name);
    if (existsSync(join(place, "package.json"))) return place;
  }
  return undefined;
}

/** The folders of these packages and of all they need. The agents are the ones the user has installed, so theirs stay out. */
export function needed(names: string[]): Set<string> {
  const found = new Set<string>();
  const add = (name: string, from: string, isOptional: boolean): void => {
    if (/claude-agent-sdk-/.test(name)) return;
    const folder = find(name, from);
    if (!folder && !isOptional) throw new Error(`${name} is not installed, ${from} needs it`);
    if (!folder || found.has(folder)) return;
    found.add(folder);
    const { dependencies, optionalDependencies, peerDependencies } = JSON.parse(
      readFileSync(join(folder, "package.json"), "utf8"),
    );
    for (const one of Object.keys(dependencies ?? {})) add(one, folder, one in (optionalDependencies ?? {}));
    for (const one of Object.keys({ ...optionalDependencies, ...peerDependencies })) add(one, folder, true);
  };
  for (const name of names) add(name, ROOT, false);
  return found;
}

/** `system`: whether the parts of a library for this one, such as `linux-x64`, are wanted. */
export function copyLibraries(app: string, system: (name: string) => boolean): void {
  /** Without what is there for other systems, and for those who look for defects in the libraries. */
  const isUseful = (file: string) =>
    !/\.(?:pdb|map|d\.[cm]?ts)$/.test(file) && (basename(dirname(file)) !== "prebuilds" || system(basename(file)));
  for (const folder of needed(OUTSIDE)) {
    // A package inside of another one is found by itself and copied to its own place.
    const filter = (file: string) => isUseful(file) && (file === folder || basename(file) !== "node_modules");
    cpSync(folder, join(app, folder.slice(ROOT.length + 1)), { recursive: true, filter });
  }
}
