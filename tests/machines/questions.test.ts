import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { cleanEnv, type Vars } from "../../src/main/env/exec";
import { Questions } from "../../src/main/machines/questions";
import type { MachineQuestion } from "../../src/shared/machines";

const SCRIPT = join(resolve(import.meta.dirname, "../.."), "resources", "ssh", "ask.cjs");
const KNOWN = [
  "The authenticity of host 'server (10.0.0.1)' can't be established.",
  "ED25519 key fingerprint is SHA256:rni/A6P+KHQ/x.",
  "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
].join("\n");

const changed = vi.fn<(questions: MachineQuestion[]) => void>();
const questions = new Questions(SCRIPT, changed);
const refused = vi.fn();
const open = () => changed.mock.lastCall?.[0] ?? [];

/** Asks as `ssh` does: starts the program of the variables with the question. */
function ask(vars: Vars, text: string): Promise<{ code: number | null; said: string }> {
  return new Promise((done) => {
    const child = spawn(vars.SSH_ASKPASS ?? "", [text], { env: cleanEnv(vars) });
    let said = "";
    child.stdout.on("data", (more) => {
      said += more;
    });
    child.on("close", (code) => done({ code, said }));
  });
}
const asked = () => vi.waitUntil(() => open()[0], 5000);

afterEach(() => {
  changed.mockClear();
  refused.mockClear();
});

it("asks for a password and passes the answer on unchanged", async () => {
  const { vars, stop, hasTold } = await questions.allow("m", refused);
  const answer = ask(vars, "me@server's password: ");
  const question = await asked();
  expect(question).toMatchObject({ machineId: "m", text: "me@server's password: ", kind: "secret" });
  questions.answer(question.id, 'пароль "\\ $x ');
  expect(await answer).toEqual({ code: 0, said: 'пароль "\\ $x \n' });
  expect(hasTold()).toBe(true);
  expect(refused).not.toHaveBeenCalled();
  expect(open()).toEqual([]);
  stop();
});

it("shows a question about an unknown machine as `ssh` has put it", async () => {
  const { vars, stop } = await questions.allow("m", refused);
  const answer = ask(vars, KNOWN);
  const question = await asked();
  expect(question).toMatchObject({ text: KNOWN, kind: "confirm" });
  // The user does not know that machine.
  questions.answer(question.id, null);
  expect(refused).toHaveBeenCalledTimes(1);
  expect(await answer).toEqual({ code: 1, said: "" });
  stop();
});

it("takes the question back when the connection is over, and hears no strangers", async () => {
  const { vars, stop } = await questions.allow("m", refused);
  const answer = ask(vars, "phrase: ");
  await asked();
  stop();
  expect((await answer).code).toBe(1);
  expect(open()).toEqual([]);
  // The key of that connection is worth nothing any more.
  changed.mockClear();
  expect((await ask(vars, "phrase: ")).code).toBe(1);
  expect(changed).not.toHaveBeenCalled();
});

it("only shows what needs no answer, such as a key of hardware to touch", async () => {
  const { vars, stop } = await questions.allow("m", refused);
  const shown = ask({ ...vars, SSH_ASKPASS_PROMPT: "none" }, "Confirm user presence for key ED25519-SK");
  expect((await asked())?.kind).toBe("notice");
  stop();
  await shown;
});

it("does not stand in the way of another program that `ssh` starts", async () => {
  const { vars, stop } = await questions.allow("m", refused);
  const child = ask({ ...vars, SSH_ASKPASS: process.execPath, ADE_ASK: "" }, "--version");
  expect((await child).said.trim()).toBe(process.version);
  stop();
  questions.close();
});

it("gives every connection up that asks when the window is gone", async () => {
  const late = new Questions(SCRIPT, changed);
  const { vars } = await late.allow("m", refused);
  late.refuseAll();
  expect((await ask(vars, "phrase: ")).code).toBe(1);
  expect(refused).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
  late.close();
});
