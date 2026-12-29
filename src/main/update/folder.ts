import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { t } from "@shared/texts";
import { startAlone } from "../env/alone";
import { clearRoom, makeRoom, roomOf } from "../env/installation";
import { unpack } from "../env/unpack";
import type { Copy, Placement } from "./contract";
import { refuseWithoutSpace } from "./space";
import { LOG, type Order, READY } from "./swap";
import { versionIn } from "./version-in";

/** What the program needs of its folder to run a script without a window. */
const NEEDED = /\.(?:dat|bin)$|ffmpeg/;
const CODE = join("resources", "app");
const HELPER = join("out", "main", "update-helper.js");

/**
 * A copy of the helper outside of the folders that are exchanged: Windows does not move a folder with a program that runs.
 * It comes from the new build, which knows best how it has to be put in place.
 */
async function copyHelper(build: string, name: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true });
  const files = (await readdir(build)).filter((file) => file === name || NEEDED.test(file));
  for (const file of files) await cp(join(build, file), join(to, file));
  for (const part of ["package.json", join("out", "main")]) {
    await cp(join(build, CODE, part), join(to, CODE, part), { recursive: true });
  }
}

/** The folder of the app belongs to the user: the new one is unpacked beside it and takes its place after the end of the app. */
export function folder(takes: string, { program, args, data }: Copy): Placement {
  const [target, name] = [dirname(program), basename(program)];
  const fresh = roomOf(target);
  // Another number for every run: the helper of the run before may still be there.
  const helper = join(data, `helper-${process.pid}`);
  const ready = join(data, READY);
  let token = "";
  const isWhole = async (version: string) =>
    [name, join(CODE, HELPER)].every((file) => existsSync(join(fresh, file))) &&
    (await versionIn(join(fresh, name))) === version;
  /** From here on a helper may take the build. One that still waits since the run before has another word and gives up. */
  const release = async () => {
    await rm(ready, { force: true });
    await copyHelper(fresh, name, helper);
    token = randomUUID();
    await writeFile(ready, token);
  };
  return {
    takes,
    prepare: async ({ size, unpacked }) => {
      await rm(ready, { force: true });
      makeRoom(target);
      // The package and the helper, which is a part of the build, are in the folder for updates.
      await refuseWithoutSpace([
        { folder: target, bytes: unpacked },
        { folder: data, bytes: size + unpacked },
      ]);
    },
    place: async (archive, version) => {
      await unpack(archive, fresh);
      if (!(await isWhole(version))) throw new Error(t().update.damaged);
      await release();
    },
    resume: async (version) => {
      const wasReady = (await readFile(ready, "utf8").catch(() => "")) !== "";
      if (!wasReady || !(await isWhole(version))) return false;
      await release();
      return true;
    },
    clear: async () => {
      await rm(ready, { force: true });
      await clearRoom(target);
      await rm(helper, { recursive: true, force: true, maxRetries: 5 });
    },
    finish: async (starts) => {
      const order: Order = { target, name, data, token, args: starts ? args : null };
      const how = { vars: { ELECTRON_RUN_AS_NODE: "1" }, log: join(data, LOG), isHidden: true };
      const script = join(helper, CODE, HELPER);
      await startAlone(join(helper, name), [script, JSON.stringify(order)], how);
      return false;
    },
  };
}
