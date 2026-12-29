// Started by an agent, also from inside WSL: joins its input and output with the pipe of ADE. The argument is a file
// with the name of the pipe and the key of the tab, see src/main/browser/bridge.ts.
const { readFileSync } = require("node:fs");
const net = require("node:net");

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

let pipe;
let key;
try {
  [pipe, key] = readFileSync(process.argv[2], "utf8").split("\n");
} catch (error) {
  fail(`This program is started by Equilibrium for its agents: ${error.message}`);
}
const socket = net.connect(pipe, () => {
  socket.write(`${key}\n`);
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
});
socket.on("error", (error) => fail(`Equilibrium is not running: ${error.message}`));
socket.on("close", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
