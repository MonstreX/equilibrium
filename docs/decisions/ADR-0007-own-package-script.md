# ADR-0007: Package the app with an own script

- Date: 2026-12-27
- Status: accepted

## Context
The user needs a build for daily work in `D:\Programs`, a shortcut for it and a way to update it. The app is for one person
on one computer: no installer, no signature, no download of updates. A new library needs a good reason.

## Decision
`scripts/package.ts` (`npm run package`) puts together a folder: Electron from `node_modules` under the name of the app, the
built code and only the packages it imports (since ADR-0018 these are in the code itself, all but `node-pty`). The folder is started once on a desktop that nobody sees, with empty data.
Only then `src/main/env/installation.ts` (until ADR-0013 `scripts/install.ts`) swaps it with the installed one and keeps that beside it as `Equilibrium.previous`.
The icon and the version get into the program with the functions of Windows, called by `scripts/windows.cs`; the C# compiler
is a part of Windows.

On Linux (since 2026-12-29) the same script installs into `~/.local/share/Equilibrium/app` and writes a file for the menu,
`~/.local/share/applications/equilibrium.desktop`; the program itself is not changed. The build is tried on a screen in memory
(`xvfb-run`), because Electron fails without any screen. What differs stands in `scripts/platform-windows.ts` and `platform-linux.ts`.

Since 2026-12-29 others build it too: a new installation goes to `%LOCALAPPDATA%\Programs\Equilibrium`, and one that is
already in `D:\Programs` is updated there. `npm ci` fetches Electron, which no longer does it by itself.

For others `npm run release` packs the finished folder (`scripts/release.ts`): a zip and since ADR-0017 an installer on Windows, on Linux a `.deb` that puts the app into
`/opt/Equilibrium` and into the menu, and a `.tar.gz`. The tools for it are a part of the systems. The app updates itself from these
packages, see ADR-0013.

## Alternatives
- electron-builder or Electron Forge: many dependencies for an installer and updates over the network that are not needed.
- Only a shortcut to the project folder: an unfinished change would break the program the user works with.

## Consequences
- An update is refused while the app or its core runs from the folder: the terminals of the user would end.
- The data of the user are in `%APPDATA%\Equilibrium` and are not touched by an update. A build that is older than the data
  may not understand them, so going back to `Equilibrium.previous` is safe only right after an update.
- Agents are not in the package: the app starts the ones the user has installed.
- `ADE_TEST_APP=dist\Equilibrium\resources\app` runs the live tests against the files of the package.
