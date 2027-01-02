#!/usr/bin/env node
// The same as `fake-gh.cs`, for Linux.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.env.FAKE_GH;
if (!folder || existsSync(join(folder, "off"))) {
  console.error("To get started with GitHub CLI, please run:  gh auth login");
  process.exit(4);
}
const args = process.argv.slice(2);
appendFileSync(join(folder, "calls.txt"), `${args.join("\n")}\n--\n${readFileSync(0, "utf8")}\n==\n`);
const open = join(folder, "open.json");
if (args[1] === "list") process.stdout.write(existsSync(open) ? readFileSync(open, "utf8") : "[]");
else console.log("https://github.com/test/shop/pull/42");
