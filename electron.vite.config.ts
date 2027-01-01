import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";
import { OUTSIDE } from "./scripts/outside";

const shared = { "@shared": resolve(import.meta.dirname, "src/shared") };

/** The built page runs only its own scripts. The dev server needs inline ones, so the policy is added on build. */
const contentPolicy: Plugin = {
  name: "content-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      injectTo: "head-prepend",
      attrs: {
        "http-equiv": "Content-Security-Policy",
        content:
          "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; media-src 'self'; frame-src equilibrium-frame:",
      },
    },
  ],
};

export default defineConfig({
  main: {
    resolve: { alias: shared },
    build: {
      externalizeDeps: false,
      rollupOptions: {
        external: OUTSIDE,
        input: {
          index: resolve(import.meta.dirname, "src/main/index.ts"),
          // A program of its own, see ADR-0003.
          core: resolve(import.meta.dirname, "src/main/core.ts"),
          // Joins the core on a server with the window, see ADR-0015.
          relay: resolve(import.meta.dirname, "src/main/relay.ts"),
          // A thread of the core, see ADR-0008.
          "text-worker": resolve(import.meta.dirname, "src/main/agents/text-worker.ts"),
          // Puts a new version in place after the end of the app, see ADR-0013.
          "update-helper": resolve(import.meta.dirname, "src/main/update/helper.ts"),
        },
      },
    },
  },
  preload: {
    resolve: { alias: shared },
    build: {
      rollupOptions: {
        input: { index: resolve(import.meta.dirname, "src/preload/index.ts") },
        // A sandboxed preload must be CommonJS.
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    resolve: { alias: shared },
    plugins: [react(), contentPolicy],
  },
});
