# ADR-0018: A quick start from a slow disk, and a splash

- Date: 2027-01-01
- Status: accepted (asked for by the user on 2027-01-01: the libraries in one file, and a splash that is there at once)

## Context
From a hard disk the first start after a start of Windows took almost a minute, and nothing was on the screen in this time. From an SSD the same build needs a second.
Measured on that hard disk, past the memory of Windows, alone and with four other programs reading:

| | alone | with four others |
|---|---|---|
| 251 small files of libraries that the core reads | 3.1 s | 6.2 s |
| the program, 251 MB, a third of it at scattered places as Windows loads it | 9.6 s | 20 to 49 s |
| the whole program, fetched in one go, and its loading after that | 5 to 7 s | 5 s |

## Decision
- **The libraries are built into the code** of the core and of the process with the window. Only `node-pty` stays beside it, as it has native parts (`scripts/outside.ts`). The package has
  about 800 files and no longer 5100, which also makes unpacking, updating and the check by an antivirus shorter. `THIRD-PARTY.txt` names the licences of all libraries as before.
- **In Windows the shortcuts start a small program**, `EquilibriumStart.exe` (`scripts/start.cs`, 40 KB, compiled with the compiler that Windows has). It shows the logo, the name and the sign of work of the app within
  0.1 to 0.3 s, asks Windows to fetch the program and the files of every start in one go, starts `Equilibrium.exe` with its own arguments and goes away when a window of the app is there.
- **The program is fetched as a program** (`SEC_IMAGE` and `PrefetchVirtualMemory`). Windows keeps the pages of a program apart from those of the same file read as bytes: after an ordinary reading the loading took as long
  as without it.
- **`Equilibrium.exe` stays the app**, under this name. The published versions copy and start the file with this name from the new build when they update themselves, so nothing else may have it. It can still be started itself,
  only without the splash; the app does so after an update.
- **The app leads its own shortcuts there**, some seconds after its start: those in the Start menu, on the desktop and pinned to the taskbar that start this very `Equilibrium.exe`. Others stay as they are.
- The app leaves the two colours of its theme in `splash.txt` in its data. Without that file the splash follows Windows.
- No splash if a window of the app is open. A second click during a start does nothing. If the app ends without a window, or none comes for two minutes, the splash goes away; if the app cannot be started, a message says why.

## Alternatives
- A splash made by Electron: it comes only after the big file has been read and checked, which is what takes the time.
- To move the app to the SSD: the quickest of all, but the place is up to the user, who does not want it now. Not everybody has one.
- To fetch only the parts of the program that a start needs: they are about half of it at some hundred places, different in every version of Electron, and a list of them would have to be made with every build.
- An archive `asar` for the libraries, as VS Code has: one file too, but their code would still be read and translated in full, and programs of the system cannot read in it.
- To open the window beside the start of the core and not after it: the core now needs 0.2 s, so little would be gained, and both would read at the same time.

## Consequences
- Linux has no such program: there the app starts itself.
- The gain on a hard disk after a start of Windows is calculated from the parts above; the whole was measured only from an SSD: interface after 0.8 s instead of 1.0 s.
- The whole program goes into the memory, 251 MB, of which Windows may take back what nobody uses.
- The small program is not signed either, so an antivirus may look at it longer at its first start.
- Who goes back to a version before this one by hand needs a shortcut to `Equilibrium.exe` again.
- A library with native parts has to be named in `scripts/outside.ts`.
