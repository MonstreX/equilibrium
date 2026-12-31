# Equilibrium

Desktop app for Windows 11 and Linux: projects, terminals, agent chats and a browser. What it has to do is in `SPEC.md`,
how it is built in `docs/architecture.md`, why in `docs/decisions`, the state of the work and what is open in `PROGRESS.md`. Read `PROGRESS.md`
before going on, and of `SPEC.md` only the sections about the part you change. Read the architecture before adding modules, layers or
dependencies; a change of it needs a new decision.

- `npm run dev` starts the app, `npm run build` builds it. `ADE_DATA_DIR` points tests to a separate state folder.
- `npm run package` installs the app or updates the installed one (`docs/decisions/ADR-0007-own-package-script.md`).
- Typical things look and behave as in VS Code and the IDEs of JetBrains.
- Numbers of versions and the steps of a release follow `docs/decisions/ADR-0016-version-numbers.md`, always: corrections raise the last number, something new
  the middle one. Only a release changes the number.

## Checks

Before every commit: `npx biome check src tests`, `npm run typecheck`, `npm test`. Files in `src` have at most 500 lines.

- `npm run test:app` tries the built app in real windows out of sight, in about five minutes. On Windows it needs WSL; the
  variable `ADE_TEST_DISTRO` names the system, `Ubuntu` without it. The tests of Codex need Codex installed by npm. Only
  `input.e2e.ts` takes the clipboard, and gives it back.
- With `ADE_TEST_APP=dist\Equilibrium\resources\app` the same tests use the files of the package.
- Tests never start the user's real agents and never change their profiles (`~/.claude*`, `~/.codex`): stand-ins answer instead.
- Never weaken, skip or delete a test and never switch off a rule of the linter to get a change through.

## Language

Code, comments, documents and commit messages are in English. Other languages stand only in `src/shared/texts`, as languages of
the interface, in `docs/manual/<language>` and in the data of tests.

The manual for users is in `docs/manual`, the same pages in every language. A change of what the user sees changes it, too. Bold there means words
of the window: `tests/manual.test.ts` compares them with the dictionaries.
