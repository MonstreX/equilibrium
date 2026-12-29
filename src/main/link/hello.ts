import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Wire } from "./wire";

const ANSWER_MS = 5000;

const hello = z.object({ nonce: z.string().min(32).max(200) });
/** What the core tells about itself: the build it was started from, and whether it is already coming to its end. */
const about = z.object({ build: z.string(), ending: z.boolean() });
export type About = z.infer<typeof about>;
const answer = about.extend({ proof: z.string(), nonce: z.string().min(32) });
const last = z.object({ proof: z.string() });

const newNonce = () => randomBytes(32).toString("hex");

/** The name of the side is a part of the proof, so nobody can send it back as their own. */
function proof(secret: string, side: "app" | "core", nonce: string): string {
  return createHmac("sha256", secret).update(`${side} ${nonce}`).digest("hex");
}

function isProof(given: string, expected: string): boolean {
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

/** The core's side: any program of this computer may open the pipe, but only the app knows the secret. */
export async function receiveApp(wire: Wire, secret: string, about: About): Promise<boolean> {
  const { nonce } = await wire.next(ANSWER_MS, (message) => hello.parse(message));
  const own = newNonce();
  wire.send({ proof: proof(secret, "core", nonce), nonce: own, ...about });
  return wire.next(ANSWER_MS, (message) => {
    if (!isProof(last.parse(message).proof, proof(secret, "app", own))) return false;
    // At once: the first call of the app may stand right behind its proof, and be a long one.
    wire.trust();
    return true;
  });
}

/** The app's side. Returns what the core tells about itself, or `null` if this is not the core that has written the secret. */
export async function greetCore(wire: Wire, secret: string, timeout = ANSWER_MS): Promise<About | null> {
  const nonce = newNonce();
  wire.send({ nonce });
  const given = await wire.next(timeout, (message) => answer.parse(message));
  if (!isProof(given.proof, proof(secret, "core", nonce))) return null;
  wire.send({ proof: proof(secret, "app", given.nonce) });
  wire.trust();
  return { build: given.build, ending: given.ending };
}
