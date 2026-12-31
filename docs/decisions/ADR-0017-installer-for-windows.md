# ADR-0017: An installer for Windows with NSIS

- Date: 2026-12-31
- Status: accepted (asked for by the user on 2026-12-31)

## Context
Others got a zip on Windows (ADR-0007): they had to unpack it and find the program in it. The app was neither in the Start menu nor in the list of installed apps, and
Windows shows notifications only of an app with a shortcut in the Start menu that has its id. ADR-0007 and ADR-0013 refused an installer as long as the app was for one
person: nobody needs the rights of the administrator, and an unsigned installer is stopped more often than a folder.

## Decision
`npm run release` makes `Equilibrium-<version>-windows-x64-setup.exe` beside the zip, from the same finished folder: `scripts/setup.nsi`, compiled by `scripts/setup.ts`.

- **NSIS**, fetched once from its own page into `dist/tools` and checked by a SHA-256 that stands in `setup.ts`. It is neither installed nor a dependency of npm.
- **For the user alone**, without the rights of the administrator, into `%LOCALAPPDATA%\Programs\Equilibrium` or a folder they choose. A folder with other files is refused.
- **Language**: that of Windows is chosen already in a small window at the start and can be changed there; English where Windows has another one. Own texts stand in the
  dictionaries of the app (`src/shared/texts/*/setup.ts`), the others come from NSIS. Its small window has a "Cancel" in English, and the buttons of messages follow Windows.
- **The same rules as `src/main/env/installation.ts`**: the new build is written to `<folder>.new` and takes its place only when it is whole, the one before stays as
  `<folder>.previous`, a failure puts everything back, an open app is not touched, and only folders with `build.json` are ever replaced or deleted. An older version asks first.
- **Only for the first time**: the app goes on updating itself from the zip (ADR-0013), so `whats-new.json` does not name the installer. An update replaces the whole
  folder, so the uninstaller stands outside of it, in `%LOCALAPPDATA%\Equilibrium Setup`. After the exchange the helper of the update writes the new version into the
  list of apps (`src/main/env/listed.ts`), for the entry that names this very folder.
- **Uninstalling** removes the folders of the app, its shortcuts and its entry. The projects and settings in `%APPDATA%\Equilibrium` go only if the user ticks a box that is empty at first.
  Both are moved aside first, so nothing is deleted while a copy of the app is open. Without a window (`/S`) the box is the switch `/DATA`. A shortcut that starts another copy stays.
  Folders are deleted by an own function: `RMDir /r` of NSIS also empties the folders that links lead to.

## Alternatives
- Inno Setup: as good, but it comes as an installer itself, NSIS as a plain archive.
- electron-builder with NSIS inside: many dependencies, a layout and updates of its own (ADR-0007).
- WiX and MSI: for administrators of many computers, awkward for one user.
- MSIX and the Microsoft Store: need a signature or an account of a publisher.
- An installer of our own in C#: all of the above again by hand.

## Consequences
- The installer is not signed, so SmartScreen may warn as it does about the program. Only a signature changes that.
- The first `npm run release` on a computer needs the network for NSIS.
- The rules of an installation exist twice, in TypeScript and in the script of NSIS. A change of one needs a look at the other; `tests/app/setup-windows.e2e.ts` runs the real installer under a
  name of its own.
- Who has unpacked a zip before is not in the list of apps. The installer can take over that folder: it has to be chosen by hand.
