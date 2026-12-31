import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startAlone } from "../env/alone";
import { ABOUT, exchange, InstallationError, type Obstacle, runningFrom } from "../env/installation";
import { listVersion } from "../env/listed";

/** What the app tells the helper of the version after it: only new fields may come, none may change its meaning. */
export interface Order {
  /** The folder of the app; the new build is beside it. */
  target: string;
  /** The program in it. */
  name: string;
  /** The folder for what an update needs. */
  data: string;
  /** What is in the file `READY` as long as this order counts. */
  token: string;
  /** What the app is started with afterwards; `null` if it stays closed. */
  args: string[] | null;
}

/** Why the new build has not got into its place, for the next start of the app. */
export interface Failure {
  obstacle?: Obstacle;
  message: string;
}

export const LOG = "helper.log";
export const PROBLEM = "problem.json";
/** It is there only while the build beside the app is whole, and names the only order that may take it. */
export const READY = "ready.txt";

/** The app ends in a second or two. If the user has opened it again meanwhile, its folder stays as it is. */
const PATIENCE = { starts: 60_000, stays: 20_000, again: 500 };
/** For the end of an app whose folder could not be exchanged. */
const LAST_MS = 10_000;

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function counts({ data, token }: Order): boolean {
  try {
    return readFileSync(join(data, READY), "utf8") === token;
  } catch {
    return false;
  }
}

type Outcome = Failure | "done" | "off";

async function putInPlace(order: Order, patience: number, again: number): Promise<Outcome> {
  const end = Date.now() + patience;
  for (;;) {
    // The app was opened again, and it has taken the build over or begun another one.
    if (!counts(order)) return "off";
    try {
      exchange(order.target);
      return "done";
    } catch (error) {
      const obstacle = error instanceof InstallationError ? error.obstacle : undefined;
      const mayPass = obstacle === "open" || obstacle === "held";
      if (!mayPass || Date.now() > end) return { obstacle, message: (error as Error).message };
      await pause(again);
    }
  }
}

/** A start while the old app is still closing would only wake that one. Returns `false` if it stays open. */
async function hasEnded(target: string, again: number): Promise<boolean> {
  const end = Date.now() + LAST_MS;
  try {
    while (runningFrom([target]).length > 0) {
      if (Date.now() > end) return false;
      await pause(again);
    }
  } catch (error) {
    // Nobody tells what runs, so the time has to do.
    console.error(error);
    await pause(again);
  }
  return true;
}

function report(data: string, outcome: Outcome): void {
  const words = { done: "The new build is in its place.", off: "The app has been opened again, nothing is done." };
  console.log(`${new Date().toISOString()} ${typeof outcome === "string" ? words[outcome] : outcome.message}`);
  if (typeof outcome === "string") return;
  try {
    writeFileSync(join(data, PROBLEM), JSON.stringify(outcome));
  } catch (error) {
    // The app has to come back all the same; it says then that the new version is not there.
    console.error(error);
  }
}

/** The app works with a wrong number in the list of Windows, too. */
function listNew(target: string): void {
  try {
    listVersion(target, String(JSON.parse(readFileSync(join(target, ABOUT), "utf8")).version));
  } catch (error) {
    console.error(error);
  }
}

/** Waits for the end of the app, exchanges its folder and starts it again, also the old one if that has failed. */
export async function swap(order: Order, patience = PATIENCE): Promise<void> {
  const { target, name, data, args } = order;
  const outcome = await putInPlace(order, args ? patience.starts : patience.stays, patience.again);
  report(data, outcome);
  if (args && (outcome === "done" || (await hasEnded(target, patience.again))))
    await startAlone(join(target, name), args);
  if (outcome === "done") listNew(target);
}
