import type { AppState } from "@shared/types";
import { z } from "zod";

/** What the window and the relay on a machine (`relay.ts`) say to each other beside the calls and events of the core. */

/**
 * The other side says something at least this often. A broken connection tells nobody that it is broken: each side
 * notices it by the silence, 35 seconds after the last word at the latest.
 */
export const BEAT_MS = 5000;
export const SILENCE_MS = 30_000;

const reply = z.union([
  z.object({ ok: z.literal(true), value: z.unknown().optional() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

/** A machine is trusted less than the own core, so everything from it is checked. */
export const fromMachine = z.union([
  z.object({ id: z.number(), reply }),
  z.object({ event: z.string().max(100), payload: z.unknown().optional() }),
  z.object({ beat: z.literal(true) }),
  /** The core there hangs, and only the user can decide about the work in it. */
  z.object({ hangs: z.enum(["silent", "ending"]) }),
  /** Something works in the core of another version, which is replaced when it has finished or by the word of the user. */
  z.object({ busy: z.literal(true) }),
  z.object({ ready: z.object({ kept: z.boolean(), state: z.unknown() }) }),
  z.object({ failed: z.string().max(10_000) }),
  /** `taken`: the core works with another window now; `lost`: it has ended. */
  z.object({ over: z.enum(["taken", "lost"]) }),
]);
export type FromMachine = z.infer<typeof fromMachine>;

export const toMachine = z.union([
  z.object({ id: z.number(), to: z.enum(["page", "core"]), method: z.string(), args: z.array(z.unknown()) }),
  z.object({ beat: z.literal(true) }),
  z.object({ decision: z.enum(["wait", "end"]) }),
]);

/** What a relay says when the core is there. */
export interface Ready {
  kept: boolean;
  state: AppState;
}

/** Longer than any message of a core, and short enough for the memory of this computer. */
export const LONGEST = 128 * 1024 * 1024;
