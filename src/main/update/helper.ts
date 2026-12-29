import { swap } from "./swap";

/** A program of its own, started by `folder.ts` at the end of the app. It gets its order as the only argument. */
swap(JSON.parse(process.argv[2] ?? "{}")).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
