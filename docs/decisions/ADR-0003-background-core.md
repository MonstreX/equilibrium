# ADR-0003: Keep terminals, agents and the state in a background process

- Date: 2026-12-25
- Status: accepted (the user approved the direction on 2026-12-25)

## Context
Shells and agents are children of the main process of Electron. A crash of the page is survived already, but a crash of
the main process ends everything, also an answer in the middle. The user wants the work to go on.

## Decision
The app is split into two processes:
- the **core**: `Store`, `Terminals`, `Chats`, accounts, limits and the job helper, everything that does not need
  Electron. It is the same `electron.exe` in Node mode (`ELECTRON_RUN_AS_NODE`), started detached by the app;
- the **app**: the window, dialogs, clipboard, links. It passes the calls of the page to the core and the events back.

They talk over a named pipe, one JSON message a line. The pipe can be opened by other programs of the same computer, so
both sides first prove that they know a random secret from a file in the data folder.

An ordinary end of the app ends the core and everything in it, as before. After a failure the core goes on; the next
start of the app connects to it and shows the tabs as they are. A core without an app ends by itself once nothing in it
has worked for half an hour. If the core fails, the app starts a new one, and the restoring of V1-V8 applies.

## Checked with a probe
A detached `electron.exe` in Node mode with `node-pty` survives a forced end of the app; a new connection gets the old
output, and the shell takes new commands. After its end nothing stays behind.

## Alternatives
- A keeper that holds only raw processes and their pipes: the app would have to rebuild the state of every terminal and
  attach to an agent in the middle of its protocol, which the Agent SDK does not offer.
- `utilityProcess` of Electron: it ends together with the main process.
- A Windows service: needs an installer and administrator rights.

## Consequences
- One more process while the app is open. Only the core writes `state.json`.
- After an update of the app a core of the old version may still run: both sides compare their versions, and an old core
  is ended in the ordinary way before a new one starts.
- Agents may go on working for a while without a window. This is wanted, but it has to be visible at the next start.
