import { basename, dirname, join, resolve } from "node:path";
import { Duplex } from "node:stream";
import { knownLanguage, setLanguage, t } from "@shared/texts";
import { Background, TakenError } from "./background";
import { afterLogin } from "./env/after-login";
import { loginVariables, withEncoding } from "./env/login-variables";
import { removeLeftovers, removeUnused } from "./env/unused";
import { staysServed } from "./link/client";
import { pipeOf } from "./link/place";
import { Wire } from "./link/wire";
import { BEAT_MS, LONGEST, SILENCE_MS, toMachine } from "./machines/talk";

/** The core goes on for as long as something works in it, and then for a day: the user may come back tomorrow. */
const REST_MS = 24 * 60 * 60_000;
/** Another window has taken the core over if somebody still listens there after this time. */
const STAYS_MS = 1000;

/**
 * Runs on a server at the end of an `ssh` connection (ADR-0015): finds the core there or starts one, and passes the
 * messages on between it and the window. It ends with the connection; the core goes on.
 */
async function start(dataDir: string, language: string | undefined): Promise<void> {
  setLanguage(knownLanguage(language));
  const wire = new Wire(Duplex.from({ readable: process.stdin, writable: process.stdout }));
  // `ssh` has already proved who is there.
  wire.trust(LONGEST);
  process.stdin.once("end", () => process.exit(0));
  process.stdin.once("close", () => process.exit(0));
  const started = Date.now();
  setInterval(() => {
    // Otherwise the core would wait for a window that is long gone, and its terminals with it.
    if (Date.now() - (wire.heard ?? started) > SILENCE_MS) process.exit(0);
    wire.send({ beat: true });
  }, BEAT_MS);

  let decide: (decision: "wait" | "end") => void = () => undefined;
  const leave = () => {
    wire.end();
    setTimeout(() => process.exit(0), 1000);
  };
  const app = resolve(import.meta.dirname, "../..");
  const script = join(import.meta.dirname, "core.js");
  const [variables, { ends, before }] = await Promise.all([loginVariables(), afterLogin()]);
  const place = { dataDir, script, scripts: join(app, "resources", "shell"), restMs: REST_MS, before };
  const core = new Background(place, {
    receive: (event, payload) => wire.send({ event, payload }),
    lost: async () => {
      wire.send({ over: (await staysServed(pipeOf(dataDir), STAYS_MS)) ? "taken" : "lost" });
      leave();
    },
    hangs: (hangs) =>
      new Promise((resolve) => {
        decide = resolve;
        wire.send({ hangs });
      }),
    busy: () =>
      new Promise((resolve) => {
        decide = () => resolve();
        wire.send({ busy: true });
      }),
  });

  wire.listen((said) => {
    const parsed = toMachine.safeParse(said);
    if (!parsed.success) process.exit(1);
    const message = parsed.data;
    if ("decision" in message) decide(message.decision);
    if (!("id" in message)) return;
    const { id, to, method, args } = message;
    if (to === "core" && method === "quit") {
      core.quit().then(
        () => wire.send({ id, reply: { ok: true } }),
        (error: Error) => wire.send({ id, reply: { ok: false, error: error.message } }),
      );
      return;
    }
    void core.pass(to, method, args).then((reply) => wire.send({ id, reply }));
  });

  Object.assign(process.env, withEncoding({ ...process.env, ...variables }));
  try {
    const ready = await core.start();
    wire.send({ ready });
    if (ends && !ready.kept) wire.send({ event: "problem", payload: { message: t().machines.endsWithLogin } });
  } catch (error) {
    wire.send(error instanceof TakenError ? { over: "taken" } : { failed: (error as Error).message });
    leave();
    return;
  }
  await tidy(app);
}

/** Older builds stay for as long as something runs from them. */
async function tidy(app: string): Promise<void> {
  const node = dirname(process.execPath);
  try {
    await removeUnused(dirname(app), basename(app));
    await removeUnused(dirname(node), basename(node));
    await removeLeftovers(resolve(app, "../.."), "new.");
  } catch (error) {
    console.error(error);
  }
}

const [, , dataDir = "", language] = process.argv;
start(dataDir, language).catch((error) => {
  console.error(error);
  process.exit(1);
});
