import assert from "node:assert/strict";
import { it } from "vitest";
import { running, startStage, until, WAITER } from "./harness";

// Git Bash breaks the chain of parent processes on every start of a program.
const stage = await startStage("stop-gitbash");
/** Makes the test's processes different from any other on the computer. */
const mark = String(Date.now() % 100_000);

it.each([
  ["a program in the foreground", "sleep 3NN", "sleep.exe"],
  ["a program behind a script", 'bash -c "ping -n 4NN 127.0.0.1 > /dev/null; true"', WAITER],
])("closing Git Bash ends %s", async (_, command, program) => {
  const tab = await stage.openShell(stage.project, "gitbash");
  await stage.type(command.replace("NN", mark));
  await until("the program runs", async () => running(program, `[34]${mark}`) === 1);
  await stage.call("closeTab", tab.id);
  assert.equal(running(program, `[34]${mark}`), 0);
});
