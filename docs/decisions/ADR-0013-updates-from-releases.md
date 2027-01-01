# ADR-0013: Updates from the releases of GitHub

- Date: 2026-12-29
- Status: accepted (asked for by the user on 2026-12-29)

## Context
Testers get finished packages from the releases of GitHub: a zip on Windows, a `.deb` and a `.tar.gz` on Linux (ADR-0007). To update they had to
look at the page themselves, delete a folder and unpack another one. The user wants a window "About" that finds newer versions, shows what is new
in a format of our own and puts them in place, and a setting for how often to look.

## Decision
- **Source**: the file `whats-new.json` of the newest release, by its usual address `releases/latest/download/` at GitHub, asked without an account, by the process with the window (`src/main/updating.ts`) through the network of
  Electron, which knows the proxy of the system. Only the name of the app is told. Drafts and early releases are not among the answers.
  Until 0.4.0 the app asked the interface of GitHub for programs. That one answers an address in the network only 60 times an hour, and everybody behind one address shares them.
- **What is new** is the file `whats-new.json`: version, date, sentences in every language of the interface, sorted into new, better and fixed. It is
  written by hand in `resources`, so every build has that of its own version. `npm run release` writes a second one for the release that also
  names the packages with their size and SHA-256. It is checked with zod and drawn as text: a tag or a link in it means nothing.
- **Trust**: the sum guards against a broken download. That the file is ours rests on HTTPS and on the account at GitHub: whoever can publish a release there can
  also change the sum. An address without HTTPS is refused.
- **Never by itself**: the app only looks by itself, weekly without another choice. A dot on the button tells of a newer version. Downloading, installing and
  restarting need a click. A silent check says nothing about a failure and tries again an hour later.
- **A contract by the way of installing** (`src/main/update/contract.ts`), as in ADR-0010, but chosen by the copy of the app and not by the system:
  - A folder of the user (`folder.ts`): the new build is unpacked beside it into `<folder>.new`. When the app and its core have ended, a helper exchanges the
    folders as `npm run package` does, with the same code (`src/main/env/installation.ts`): the build before stays as `<folder>.previous`, after a failure the
    folders go back, and the app is started again in any case.
  - A `.deb` (`debian.ts`): `pkexec apt-get install`, so the system asks for the password. Only the restart is left then. In Linux
    the app does not use `app.relaunch` of Electron for it: that sets `no_new_privs`, and neither `pkexec` nor `sudo` would work in the new app.
  - Started from the sources, or no file for this copy: only the page of the release is offered.
- **The helper** (`helper.ts`, a program of its own in `out/main`) runs with a copy of the new program outside of these folders, because Windows does not move a
  folder with a program that runs. It comes from the new build: a mistake in this step can still be repaired by the release that brings it. The
  order it gets from the older app (`Order` in `swap.ts`) may only get new fields.
- **Later**: a version that is ready is put in place when the app is closed. Not at the end of the system, which could end the helper halfway: the next run finds the
  version still ready.
- **Only a whole build**: `<data>/updates/ready.txt` is there only while the build beside the app is whole, and holds a word that only the last order knows. An app that is
  opened again takes the build over with a new word or removes the file before it begins another update, so a helper that still waits gives up.
- **What went wrong** is told at the next start in any case: the app writes down what it is about to do (`prepared`, `placing`), the helper why it could not.
- **State**: the last check, the release that was found and whether it was put off are in `<data>/updates/updates.json`. They belong to the process with the window, so they are
  not in the state of the core. The setting `updateCheck` is.

## Alternatives
- `electron-updater`: needs the installers of electron-builder, which we do not have (ADR-0007), and shows Markdown.
- An installer for Windows: nobody needs the rights of the administrator now, and an unsigned installer is stopped more often than a folder. (Since ADR-0017 there is one for the first
  installation. Updates go the same way as before.)
- A helper in PowerShell and `sh`: nothing to copy, but the exchange with its way back would exist three times, and hidden scripts are what antivirus programs
  look for.
- Changing single files while the app works: Windows keeps the program and its libraries locked.
- A signature of our own beside the sum: worth it only with a key that is not on the computer that publishes. It can be added to the file later.

## Consequences
- `scripts` takes `installation.ts` from `src/main/env` as it is, so that file imports nothing but Node.
- For a while an update needs the space of the package and twice that of the unpacked build. `whats-new.json` tells both sizes, and this is checked before the download.
- If the power fails between the two moves of the exchange, the folder of the app is missing and nothing can start: rename `<folder>.previous` back by hand (in the README).
- The app writes beside its folder. In a folder that it may not change, such as `C:\Program Files`, it says so before the download.
- `ADE_UPDATE_SOURCE` names another source. Tests use a server of their own or an address where nobody answers.
- A release must have `whats-new.json`; without it only its page is offered.
