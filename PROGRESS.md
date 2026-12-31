# Progress

What the app has to do is in `SPEC.md`, how it is built in `docs/architecture.md`, why in `docs/decisions`. Here is the state of the work, what is open,
and what was learnt on the way. Keep it short: replace what is no longer true.

## State (2026-12-31)

Version 0.2.0 is the release of 2026-12-31, 0.1.0 was the first one for testers. Everything in `SPEC.md` is done except the search in the title bar (H4) and projects on a server (R1 to R10), which are in work
(ADR-0015). The app works in Windows 11 with WSL and on Linux (Debian 13, GNOME 48, Wayland and X11).

Of projects on a server there are the connection (R1, R2, R10), terminals, files, git, and agents: chats, accounts, logins, limits and notices. The list of past conversations, handing over to another
agent in a new tab and the browser are not offered there yet. The tests have a stand, `tests/app/ssh-stand.ts`: an own `sshd` without administrator
rights in WSL or on Linux, with a home of its own, stand-ins for the agents, and a line that can be slowed down, frozen and cut. `server.e2e.ts` runs only with a real server
(`ADE_TEST_MACHINE`, `ADE_SSH_CONFIG`), `server-password.e2e.ts` only with one that takes a password (`ADE_TEST_PASSWORD_SERVER`, `ADE_TEST_PASSWORD`).

The manual for users is in `docs/manual`, in English and Russian. The app itself does not lead to it yet.

Last whole runs: 1709 unit tests, none failed; 539 tests of the built app on Windows, none failed. On Debian 395 before the work on servers, none failed;
since then only the 28 of servers, none failed.

## Known defects

- Servers, to be closed before a release: a core of an older build on a server is replaced without a question when the app joins it, and what runs in its terminals ends (R8). Text typed into a
  file or a chat of a server while the connection is broken is lost if the window is closed before the connection is back; until then it stays. A message to an agent there may have arrived although the
  connection broke before the answer: then it also comes back into the field. The manual says nothing about servers yet.
- Linux: if the computer is shut down while the app is open, the next start says that the last run ended with a crash. Nothing is lost. The cause is not known.
- An agent typed into a shell by hand stays under the old account after the usual account of the project has been changed. Only `AgentWatch` knows the real one.
- If `/usage` answers with an empty list of limits, it replaces the numbers known last, and the bars are gone until the next answer (`LimitReader.update`).
  Found in the code, never seen.
- If the user went back to an earlier message right before the conversation was compacted, its older part also shows the branch that was left: go back from
  `logicalParentUuid` of the border.
- If 256 MB of a conversation hold no message of the user, the answer at the border of the loaded part is torn: the numbers of its blocks must not depend on
  the place where the reading began (`agents/claude/reader.ts`).
- Very fast steps of `Ctrl` and the mouse wheel may get lost while the state of the app is hundreds of kilobytes large (`zoom.ts`).
- A handover document that Codex writes itself may miss the last answer: seen once in four runs of `codex.e2e.ts`. Perhaps the handover began before Codex had
  saved it.
- A 51st own agent is refused by the schema without a clear message.
- A stopped subagent with a nested one leaves the inner card "running".
- In a chat `Ctrl` + `F` searches only the loaded part.
- On Linux and in WSL a program that clears its environment (`env -i setsid …`) or runs through `sudo` outlives its tab: it is found by the variable `ADE_TAB`.

## Not tried

- Agents on a server: only stand-ins have worked there. The login of Codex there is `codex login --device-auth`, which the user has to allow in the security settings of ChatGPT; that of
  OpenCode is the usual one.
- Linux: Codex and OpenCode, KDE, fish and ksh, a real graphics card, several monitors, a fractional scale, files dragged from other programs, sounds.
- A restart of Windows itself while the app is open. By design everything comes back.
- How real agents take the shortened record of a chat inside of a message (C25): only stand-ins have got it.
- The first installation into `%LOCALAPPDATA%\Programs`: only the choice of the folder is tested.
- Updates: the question for the password on a desktop of Linux, and a download from GitHub there. On Windows 0.1.0 was updated to 0.2.0 from GitHub.

## Tests that fail now and then

One file of the tests with a window takes up to 0.9 GB. Three at a time have stopped a machine with 2 GB and no swap: give such a one a single worker.

`shells`, `shell-line` and `browser-crash` ("answers an agent with the page it has opened…") have failed once or
twice in a whole run of `npm run test:app`. The cause is not known. A busy computer makes tests miss their time: look at the load first. The unit tests `install`,
`link` and `acp` start new processes of PowerShell; if the first question to WMI takes seconds, the system is at fault, not the test.

`groups` failed once (2026-12-30) while other programs took the whole processor: a folded group stayed open after a project was dropped into it. A group opens
under a project that is held over it for a moment, and a test on a busy computer lets go later than that. Six runs of it after that passed.

Once (`language`, 2026-12-30) the folder of a test could not be removed (`EBUSY`): a PowerShell that the app had ended a few seconds after its start had its exit code, but its last
thread hung inside of Windows, also after its console was gone. Nothing but a restart of Windows removes such a process.
The same error in `project-sign` (2026-12-30) came from WSL: its own relay, `/init` of root, stayed after the end of its command, and with it a
`wslhost.exe` with that folder as its working folder. Nothing of the app was left; eight runs of the file after that passed.

## Planned

- The search in the title bar (`Ctrl` + `P`).
- The choice of the view and "Go on" below the list of conversations can go when the buttons of the rows have proved themselves: only the account is left there then.
- Status of files inside submodules; the match in a clipped line of an action.

## Learnt on the way

- `cpSync` of Node 22 on Windows spoils letters outside of ASCII in the paths and says nothing: the files get into another folder. The `tar.exe` of Windows cannot open such a path: it gets the
  archive as its input and the folder as the current one.

- Claude Code takes a message without `priority` (or with `next`) into the running answer at its next step; only `later` waits for the end. `cancelAsyncMessage` gives back
  one that waits and refuses one that has begun. Tried with the real program and a pretended API.
- Codex answers `turn/steer` at once, but the message is safe only when it comes back as a `userMessage` with our `clientId`: after an interrupt before that it is lost, so
  the app keeps it in its queue until then.
- Codex locks a conversation for the program that has it open (`thread-writer-locks/<id>.lock` in the profile, a lock of the system). `codex` in a terminal leaves it to a
  service (`--managed-daemon`), which lets go 60 seconds after the last window. With options of its own (`-c`), as in our terminals, it works without the service.
  Windows names the holder by the Restart Manager (`env/windows-holder.ts`), Linux by `/proc/locks`.
- Limits of Claude come from `/usage` on a schedule; an agent in a terminal tells them also through `statusLine`.
- The state of an agent in a terminal is read from the title of the window that it sets itself, without hooks: `✳` waits, running dots of Braille work.
- Closing a tab ends all that was started from it, also programs with windows (ADR-0002).
- The console comes from `node-pty` (`useConptyDll`): that of the system leaves a `conhost.exe` after every terminal. With it `node-pty` does not tell the end of a shell
  while another program works in its console. That is why `src/main/terminal/pty.ts` uses its private fields: check them with every update. The version is pinned
  (ADR-0005).
- At an ordinary end the state is saved twice: before terminals and agents end, and after it.
- In cmd a command begins with Enter after the prompt and ends with a mark in `PROMPT`. Prompts inside a batch file are told apart by the title: cmd puts it back before its
  own prompt, but not between the steps of a file.
- A minimised window is not slowed down (`backgroundThrottling: false`), otherwise programs with long output would stop. This has to be checked without Playwright: it keeps a
  page awake by itself.
- cmd cannot work in folders of WSL and of the network. In projects of WSL it is not offered (`offeredShells`). The app maps no network drives.
- The class `terminal` belongs to xterm, so our block is called `terminal-view`. A hidden terminal keeps its size (`visibility`), otherwise its program would shrink.
- For the main profile of Claude `CLAUDE_CONFIG_DIR` is not set: with it Claude looks for `.claude.json` in another place.
- Tools of the browser are built into chats of Claude by the SDK; Codex and agents in terminals get them through the pipe.
- The search for accounts that nobody asked for ends (`searched`) only when an account has been found or removed. If an agent answers whose account is not in the list, the app
  searches once more (`AccountDesk.findLogin`). A stopped WSL is not started for this.
- Files of a tab are not written anew if their content is the same, only their time is renewed (`renewFile` in `accounts/status.ts`): an agent started at that moment would find an
  empty file and take the main account, and `ade.bash` compares the time.
- Under Wayland Electron 45 does not send `ready-to-show`: on Linux the window is also shown half a second after its page is loaded (`src/main/first-show.ts`).
- Without a graphics card WebGL draws the terminal with gaps; the page draws it itself there (`drawsWhole` in `terminal/session.ts`).
- On Linux a keeper (`KEEPER`, plain `sh`) lives beside the core: when the core dies, even killed, its input ends, and it stops everything with the marks of the tabs. `node-pty` has no
  `_agent` there; `onExit` tells the end of a shell.
- OpenCode is tried apart from the user's own by `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` and `USERPROFILE`; `opencode debug paths` shows whether it is.
