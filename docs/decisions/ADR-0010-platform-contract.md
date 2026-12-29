# ADR-0010: The host behind a contract, and Linux as the second one

- Date: 2026-12-28
- Status: accepted by the user on 2026-12-28

## Context
Projects inside of Linux work through WSL, but the app itself takes Windows for granted. `EnvId` is `win` or `wsl:<system>`, and
`win` means two things at once: "the computer the app runs on" and "paths and rules of Windows". Counted in the code on
2026-12-28: 61 comparisons with `win` in 29 files, 23 of them in `src/main/env`, where they belong. `distroOf` takes everything
but `win` for a system of WSL.

## Decision
- **`EnvId` gets `linux`.** The two meanings are asked separately: `isHost(env)` (files and programs are reached directly) and
  `pathsOf(env)` (separator, case). A few places mean a third thing, "the shells and programs there are those of Windows, with
  the paths they take and print": `isWindows(env)` (added on 2026-12-29). All of them stand in `src/shared/env.ts`. Comparisons with `win` outside of it go. This step is done on Windows and
  changes nothing.
- **Two contracts**, because `env` must not know Electron, and only `env` starts processes:
  - `src/main/env/host-contract.ts` for the core, with `windows.ts` and `linux.ts` beside it, chosen once in `host.ts` (planned as a
    folder `host/`; the rule `env-is-lowest` allows no imports from a folder above);
  - `src/main/desktop/` for the process with the window: sign on the icon, name of the program, end of the system, icon file. The
    buttons of the title bar, flashing and notifications were planned here too, but Electron does them the same way everywhere
    (noted on 2026-12-29).
- **What the host has to do:**

| Task | Windows today | Linux |
|---|---|---|
| End everything of a tab | Job Objects, `jobs.ps1` | the mark `ADE_TAB` in `/proc`, as for WSL today |
| End a core that hangs | command line from CIM | `/proc/<pid>/cmdline` |
| Pipe between window and core | named pipe | abstract socket, see below |
| Find programs | `.exe` on PATH and behind npm | PATH of the core; that of the login shell is open, see below |
| Shared folders of accounts | junction | symlink |
| Shells | PowerShell, cmd, Git Bash, WSL | the shells of `/etc/shells` with `ade.bash` for bash |
| Own data | `%APPDATA%` | `$XDG_CONFIG_HOME` |

- **The lock**: Windows lets only one core open a pipe with a name. Planned for Linux were a socket in `$XDG_RUNTIME_DIR` and a lock
  beside it, because a socket that is a file stays after a failure. An abstract socket (its name begins with a zero byte) is no file: the
  system lets one program have the name and frees it when that ends, so it is the lock too. Other users of the computer can reach
  it, as they can a pipe: both sides prove that they know the secret in `core.json`, which only the user can read (changed on 2026-12-29).
- **The window** was to get a list of what the host can do (`wsl`, `powershell`, `badge`). It turned out to need one word: `bridge.host` names the
  computer, `src/renderer/host.ts` asks for it, and an entry of the settings may be `onlyWindows` (stage 9b, 2026-12-29). Menus of shells and
  systems come from the core, which finds no WSL on Linux.
- **Package**: the same script (ADR-0007) puts together a folder with a `.desktop` file. AppImage and deb follow only if somebody else needs them.
- **Tests**: one set for the contract on both hosts. The live tests run on a real Linux with a screen nobody sees (Xvfb).

## Alternatives
- Conditions `process.platform` where they are needed: fast at first, but the places of today would double.
- Rename `win` to `host`: shorter code, but the saved state could not tell what its paths are.
- Only WSLg, the app of Linux in a window of Windows: good for first tries, says nothing about a desktop of Linux.

## Consequences
- A process that clears its variables escapes the mark `ADE_TAB`. A scope of systemd would catch it, but not every system has one for the
  user. It was planned beside the mark and is put off (2026-12-29): in WSL the mark alone has been enough.
- An app started from a desktop may not have the PATH that the files of the shell make, for example of nvm. So before the core starts, the
  window asks the login shell of the user for its variables (`loginVariables`, decided on 2026-12-29), as VS Code does. A shell that
  hangs holds up the start for ten seconds, and the app goes on without them.
- Without a graphics card WebGL is imitated by the processor and leaves rows of the terminal out; there the terminal is drawn by the page itself.
- `setOverlayIcon` exists only on Windows: on Linux the sign on the icon is not there, flashing and notifications are.
- On Wayland Electron 45 does not send `ready-to-show`; on Linux the window is also shown soon after its page has been loaded (`first-show.ts`).
- The buttons of the title bar work on Linux, those that the desktop shows. Wayland does not tell the app its place on the screen or that of the pointer: the
  menus, dragging and the pages of the browser had to be checked there first (done in GNOME 48 on 2026-12-29).
- `node-pty` has built files for Linux in the version that is used.
- Without a computer or a virtual machine with a desktop of Linux the last step cannot be called done.
