import { resolve } from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

/** What only Windows has: the console with its shells, WSL beside it, and Codex as npm installs it there. */
const ONLY_WINDOWS = [
  "browser-codex",
  "codex",
  "ending-shells",
  "files-wsl",
  "setup-windows",
  "start-windows",
  "stop-gitbash",
  "stop-windows",
  "stop-wsl",
  "threads",
];
const skipped = process.platform === "win32" ? [] : ONLY_WINDOWS.map((name) => `tests/app/${name}.e2e.ts`);

/** Checks of the built app in a real window. On Windows they need WSL. They take minutes, so they are not part of `npm test`. */
export default defineConfig({
  resolve: { alias: { "@shared": resolve(import.meta.dirname, "src/shared") } },
  test: {
    include: ["tests/app/**/*.e2e.ts"],
    exclude: [...configDefaults.exclude, ...skipped],
    environment: "node",
    globalSetup: ["tests/app/setup.ts"],
    testTimeout: 40_000,
    hookTimeout: 40_000,
    // Every file starts its own app, so the files run side by side.
    maxWorkers: 6,
  },
});
