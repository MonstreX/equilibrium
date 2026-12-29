# ADR-0005: Use a pre-release of node-pty

- Date: 2026-12-26
- Status: accepted

## Context
An ordinary end of the app with several terminals sometimes led to "The last run ended with a crash". The core had
crashed with 0xC0000005. node-pty 1.1.0, the last stable version, keeps its terminals in a list that the threads of all of
them change without a lock. Eight shells that end at once crash it within a few rounds.

## Decision
Use `1.2.0-beta.19`, pinned to this exact version. It has a lock around the list. The same probe passes there.

## Alternatives
- Stay at 1.1.0 and end the shells one after another: this works for the end of the app, but not for shells that end by
  themselves, for example when the helper with their processes fails.
- Build a corrected 1.1.0: needs a compiler on every computer that installs the project.

## Consequences
- `spawn` returns before the shell runs. Its process number and the reason of a failed start come a moment later;
  `src/main/terminal/pty.ts` waits for them.
- `pty.ts` uses private parts of the library. The exact version keeps an update from changing them unnoticed.
- Go to 1.2.0 when it is released. `tests/app/ending-shells.e2e.ts` shows whether a version has the defect.
