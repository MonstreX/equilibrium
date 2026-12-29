import type { ReleaseFile } from "@shared/updates";

/** The user has closed the question of the system, which is no failure. */
export class RefusedByUser extends Error {}

/**
 * How a new version gets into the place of this one. It depends on how the app has been installed: a folder of the user
 * is exchanged, a package of the system is installed by the system.
 */
export interface Placement {
  /** Which of the files of a release is for it, by the word `for` in `whats-new.json`. */
  takes: string;
  /** Before anything is downloaded: fails if the new version could not be put in place here. */
  prepare(file: ReleaseFile): Promise<void>;
  /** Does with the checked file all that can be done while the app works. */
  place(archive: string, version: string): Promise<void>;
  /** Whether the version that an earlier run has prepared is still there and can get into its place at the end of this one. */
  resume(version: string): Promise<boolean>;
  /** The update has failed or was given up: removes what has been made for it. */
  clear(): Promise<void>;
  /**
   * The app is about to end, its core has ended. `starts`: it has to be started again. Returns whether the app has to do
   * that itself.
   */
  finish(starts: boolean): Promise<boolean>;
}

export interface Copy {
  /** The program of the app. */
  program: string;
  /** What it was started with. */
  args: string[];
  /** For what an update needs meanwhile. */
  data: string;
}
