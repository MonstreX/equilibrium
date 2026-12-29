// Starts several shells and ends them at the same moment, again and again: `ending-shells.cjs <rounds> <shells>`.
const { spawn } = require("node-pty");

const [, , rounds, count] = process.argv.map(Number);

function open() {
  const pty = spawn("cmd.exe", ["/d", "/q", "/k", "prompt $g"], { cols: 80, rows: 25, useConptyDll: true });
  const first = new Promise((done) => pty.onData(done));
  const ended = new Promise((done) => pty.onExit(done)).then(() => pty._agent._conoutSocketWorker.dispose());
  return { pty, first, ended };
}

(async () => {
  for (let round = 0; round < rounds; round++) {
    const shells = Array.from({ length: count }, open);
    await Promise.all(shells.map(({ first }) => first));
    for (const { pty } of shells) process.kill(pty.pid);
    await Promise.all(shells.map(({ ended }) => ended));
  }
  process.exit(0);
})();
