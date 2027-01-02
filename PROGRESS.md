# Progress

What the app has to do is in `SPEC.md`, how it is built in `docs/architecture.md`, why in `docs/decisions`. Here is the state of the work, what is open,
and what was learnt on the way. Keep it short: replace what is no longer true.

## State (2027-01-02)

Version 0.4.0 is the release of 2027-01-01, after 0.3.0 and 0.2.0 on the day before; 0.1.0 was the first one for testers. Everything in `SPEC.md` is done except the search in the title bar (H4). Projects on a server
(R1 to R10, ADR-0015) came with 0.3.0; besides the tests the user has only begun to work with them. The app works in Windows 11 with WSL and on Linux (Debian 13, GNOME 48, Wayland and X11).

The tests of projects on a server have a stand, `tests/app/ssh-stand.ts`: an own `sshd` without administrator
rights in WSL or on Linux, with a home of its own, stand-ins for the agents, and a line that can be slowed down, frozen and cut. `server.e2e.ts` runs only with a real server
(`ADE_TEST_MACHINE`, `ADE_SSH_CONFIG`), `server-password.e2e.ts` only with one that takes a password (`ADE_TEST_PASSWORD_SERVER`, `ADE_TEST_PASSWORD`), and
`server-system.e2e.ts` only with one that may be restarted (`ADE_TEST_MACHINE_SUDO=1`): a full disk, a system that ends programs with the login, a restart.

New in 0.4.0: an installer for Windows (U8, ADR-0017), which `npm run release` makes beside the zip; projects of a server that is not connected can be removed and made inactive, and the attempts to
connect can be stopped (R5); the panel with the projects can show only icons and opens under the pointer (P6j); thin scroll bars; a light round small squares as the sign of work;
a quicker start from a hard disk and a splash in Windows (U9, ADR-0018); full access of Codex holds at once (C4); long conversations no longer hold up typing; words while something is opened (P5);
pictures of results and files in chats, and tools for agents to show a picture or a small page with scripts (C27, C28, ADR-0019);
`/compact` in a chat with Codex; the limits of all open agents are renewed by themselves; two thin bars below the icon of a project
from 50 % on (L1a), the bars in the list of projects and on tabs are off at first, and the sign of the agent stands at the icon then (L1);
one click goes on after a limit has stopped the work (C24a); a message during the work goes into the answer, or there by a link at the message (C8).

After 0.4.0, not released yet: the app looks for updates by the usual addresses of a release and not by the interface of GitHub for programs, which answers an address only 60 times
an hour (ADR-0013). Versions up to 0.4.0 still ask that one. The signs of the agents have their real forms, in the list of projects the sign stands before the path (L1),
the signs at the icons are smaller, the bars there equally thick (L1a), and the sign of work in a chat is smaller and no longer blue (C16).
The chat has another look, every part of it can be chosen (C16a), limits stand in the status bar (R3), and a message waits at the field until the agent takes it (C8).
Elements of a page go into the chat with a note (B13), a picture of the page too (B14), and pictures can be marked (C29).
Diagrams in answers are drawn (C30, ADR-0020), and a page an agent shows can be opened in a tab of its own (C28).
Newer models of Claude send what they tell the user between two actions as a block of thoughts; the chat shows it as text again (C16a, `agents/claude/notes.ts`). If such a block comes alone and in
English, nothing tells it from a thought, and it stays folded.
Texts of a chat have colours by their meaning, a line with the time of the work replaces the loader, and the width of the chat has a slider (C16, C16a).
Git in the side panel is complete (G6 to G14, ADR-0021): commits with ticks, a tree of branches, the history with lines and a search, Fetch, Pull, Push, Merge, Stash, Undo, messages by the agent
of the chat, and pull requests. A pull request from a fork into the original goes only by the page of GitHub. In WSL whatever may start a hook or a login takes about a second longer than in Windows.
The independent review of it found two major and ten small defects. All are corrected with tests, without a second review.

The manual for users is in `docs/manual`, in English and Russian. The app itself does not lead to it yet.

Last whole runs, of 0.4.0: 1899 unit tests, 624 tests of the built app on Windows and 498 on Debian, none failed.
On 2027-01-02, with everything above: 683 on Windows passed and one failed, `long-chat`: three rules of the styles (`* + *`, `:checked + span`, `li + li`) made the browser work out a whole long conversation with every
part of an answer, since a line stands below it. They are corrected, and a test looks for such rules. The next whole run, after the corrections of the review: 684 passed and two of `files` failed, as a message of git about a setting that was broken for a moment stayed over the window.
The panel does not show it any more when it only reads once more; the files this touches passed after it. Nothing since 0.4.0 was run on Debian.
Twice in a whole run, before that and on 2027-01-02, `browser-crash` told an agent that the page had crashed, though the next one was on its way; 24 tries after the first time passed. The cause is not known.

## Known defects

- Servers: a command that was entered in a terminal at the moment of a cut may have run and also come back into the field; it is not entered again by itself. Pictures of a message that waited for its turn are lost if
  its agent ends while nobody is connected; its text comes back into the field. A change of a file that was typed without a connection before the app was closed replaces one that was typed into the same tab
  from another computer since.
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

- Git in the panel: making a pull request with the real `gh` (its list of open ones was tried on 2027-01-02), servers other than GitHub, messages by real agents, and 5 000 changed files at once.
- Agents on a server: Claude Code 2.1.358 and Codex 0.180.0 have worked on a Debian (chat, permissions, stop, a cut, a crash of the core, the app closed during an answer, handing over both ways, the browser). Not tried there:
  Codex in a terminal beyond its question about the folder, OpenCode, and the login of Claude Code. The login of Codex there is `codex login --device-auth`. ChatGPT refused the code of one
  account although it was allowed, so there is a second way through the browser (`machines/login-ports.ts`). The real Codex answers at that port; a login finished in this way was not tried, only the same by hand (`ssh -L`).
- Linux: Codex and OpenCode, KDE, fish and ksh, a real graphics card, several monitors, a fractional scale, files dragged from other programs, sounds.
- A restart of Windows itself while the app is open. By design everything comes back.
- How real agents take a long record of a chat inside of a message (C25): with a short one both have answered rightly.
- The start from a hard disk after a start of Windows, as a whole: only its parts were measured there. The splash on a screen with several monitors and scales, and buttons pinned to the taskbar that are led to it.
- The first installation into `%LOCALAPPDATA%\Programs`: only the choice of the folder is tested.
- Updates: the question for the password on a desktop of Linux, and a download from GitHub there. On Windows 0.1.0 was updated to 0.2.0 from GitHub.

## Tests that fail now and then

`Stage.shot` fails if words or controls of the page lie on each other (`tests/app/overlaps.ts`): that is a defect of the layout, not of the test. `layout.e2e.ts` looks for it in every language and in the smallest window.
In parts of the run on 2026-12-31 one test each of `chat-history` and `sessions` and two of `chat` missed their time once; alone and in the whole run after that they passed.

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

- A long conversation has 20,000 elements, and to work out all their styles takes 100 ms. Two things did so again and again: a rule with `:has` that could begin at any element, such as `.modal:has(> .toasts > .toast)`, and
  writing `lang` of the page with the value it has already. `long-chat.e2e.ts` counts the elements. The browser tells the reason in a trace with `disabled-by-default-devtools.timeline.invalidationTracking`.
- Codex takes other rights only with `turn/start`. Until then it asks by the old ones, so the app answers by itself after the user has chosen full access.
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
- Without a graphics card WebGL draws the terminal with gaps; the page draws it itself there (`terminal/drawing.ts`).
- On Linux a keeper (`KEEPER`, plain `sh`) lives beside the core: when the core dies, even killed, its input ends, and it stops everything with the marks of the tabs. `node-pty` has no
  `_agent` there; `onExit` tells the end of a shell.
- OpenCode is tried apart from the user's own by `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` and `USERPROFILE`; `opencode debug paths` shows whether it is.
