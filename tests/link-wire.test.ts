import type { Socket } from "node:net";
import { Duplex } from "node:stream";
import { expect, it, vi } from "vitest";
import { greetCore, receiveApp } from "../src/main/link/hello";
import { Wire } from "../src/main/link/wire";

const SECRET = "5".repeat(64);
const ABOUT = { build: "1", ending: false };

/** A piece ends anywhere in a line. */
const PIECE = 30_000;

/** What the app writes from its proof on arrives in pieces that do not begin with a message, as they often do in Linux. */
function connected(): { app: Wire; core: Wire } {
  let held = "";
  const core = new Duplex({
    read: () => undefined,
    write: (chunk, _encoding, done) => {
      app.push(chunk);
      done();
    },
  });
  const app = new Duplex({
    read: () => undefined,
    write: (chunk, _encoding, done) => {
      held += String(chunk);
      if (!held.includes("proof") || held.includes("method")) {
        const [first, rest] = [held.slice(0, PIECE), held.slice(PIECE)];
        held = "";
        core.push(first);
        if (rest) setImmediate(() => core.push(rest));
      }
      done();
    },
  });
  const [appWire, coreWire] = [app, core].map((side) => new Wire(side as unknown as Socket));
  return { app: appWire, core: coreWire };
}

it("takes a long call that has come together with the proof of the app", async () => {
  const { app, core } = connected();
  const received = receiveApp(core, SECRET, ABOUT);
  expect(await greetCore(app, SECRET)).toEqual(ABOUT);
  const call = { method: "say", text: "x".repeat(50_000) };
  app.send(call);
  expect(await received).toBe(true);
  const heard = vi.fn();
  core.listen(heard);
  await vi.waitFor(() => expect(heard).toHaveBeenCalledWith(call));
});

it("still takes nothing long from a stranger", async () => {
  const { app, core } = connected();
  const received = receiveApp(core, SECRET, ABOUT);
  app.send({ nonce: "a".repeat(64) });
  app.send({ proof: "0".repeat(64), method: "say", text: "x".repeat(50_000) });
  await expect(received).rejects.toThrow("closed the connection");
});
