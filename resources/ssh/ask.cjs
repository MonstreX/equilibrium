// Loaded before anything else when `ssh` starts the app to ask for a password or about an unknown machine. Passes the
// question on to the running app and prints its answer, see src/main/machines/questions.ts.
const [pipe, key] = (process.env.ADE_ASK ?? "").split("\n");
// A program that `ssh` starts for another reason has the same variables.
if (key && process.execPath.toLowerCase() === (process.env.SSH_ASKPASS ?? "").toLowerCase()) {
  // Node.js would go on with the question as the name of a script.
  require("node:module").runMain = () => undefined;
  // `process.argv` takes the question for a path and changes its slashes.
  const text = process.report.getReport().header.commandLine.at(-1);
  const socket = require("node:net").connect(pipe.replace(/^@/, "\0"));
  let answer = "";
  socket.setEncoding("utf8");
  socket.on("data", (more) => {
    answer += more;
  });
  socket.on("error", () => process.exit(1));
  socket.on("close", () => {
    if (!answer) process.exit(1);
    process.stdout.write(`${JSON.parse(answer)}\n`, () => process.exit(0));
  });
  socket.write(`${JSON.stringify({ key, text, prompt: process.env.SSH_ASKPASS_PROMPT })}\n`);
}
