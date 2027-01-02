# Architecture - Equilibrium

> Source of truth for module boundaries. Changes to this file are architectural decisions: record an ADR in `decisions/`.

## System context
Equilibrium is a desktop app for one person on Windows 11 or on Linux with a desktop. It keeps projects in a sidebar and opens terminals, chats with coding
agents and a browser in tabs. It starts the installed agents (`claude`, `codex`, `opencode` and those the user adds) on the computer itself, inside WSL or on a server with Linux (ADR-0015) and never handles
their passwords or tokens. 

## Diagrams (architecture as code)
Read the relevant diagram before estimating or implementing a task, and update it in the
same change when the structure it shows changes.
| Diagram | File | Shows |
|---|---|---|
| C4 context | `diagrams/c4-context.md` | the user, agents, WSL, web sites |
| C4 containers | `diagrams/c4-containers.md` | processes of the app and their protocols |

## Modules / layers
| Module (path) | Responsibility | May depend on | Must not depend on |
|---|---|---|---|
| `src/shared` | Types, the API contract, themes, pure functions | nothing | Node, Electron, React, other modules |
| `src/main/env` | Where files and programs are: the computer itself or a system of WSL; paths, starting processes. What Windows and Linux do in different ways stands behind the contract in `env/host-contract.ts` (ADR-0010), done for Windows in `env/windows*.ts` and for Linux in `env/linux*.ts`, and `tests/env/host.test.ts` checks it | shared | Electron, other modules |
| `src/main/patiently.ts` | Repeats an action on a file that another program holds for a moment | nothing | other modules |
| `src/main/store.ts`, `state-format.ts` | The app's own state on disk, and which versions of the app may work with it | shared, `patiently.ts` | features, ipc |
| `src/main/terminal` | Shells in pseudo-terminals, their state | env, store, shared | ipc, other features |
| `src/main/accounts` | Profiles, limits, shared conversations, whatever the agent | env, store, shared | ipc, other features, `agents` |
| `src/main/chat` | Conversations with agents behind one provider interface, chats of several agents as chains of their conversations (ADR-0014), the index of what was said, copies of shown pictures and the tools to show something (ADR-0019) | env, store, shared, browser tools | ipc, `agents` |
| `src/main/agents` | One folder for every agent (ADR-0009): its chat, saved conversations, accounts, limits, terminal. `module.ts` is their contract, `core.ts` and ipc get the parts from `index.ts`; what the window has to know is in `src/shared/agents`. `acp` serves OpenCode and every agent the user adds | chat, accounts, env, store, shared, browser tools | ipc, terminal, files, git |
| `src/main/files`, `src/main/git` | File tree, previews, changed files and their drafts, history, diffs. Only through the `GitWriter` of `git/write.ts` a repository is changed (ADR-0021); what the user can do is in `git/actions.ts`, `commit.ts`, `merge.ts` and `pull-request.ts`; only `git/gh.ts` starts the program of GitHub. What an agent is asked for a message is put together in `git/described.ts`, and `ipc/describing.ts` asks it | env, store, `patiently.ts`, shared | ipc, other features |
| `src/main/browser` | The agent's side of the built-in browser (ADR-0004): tools, turns, permissions, the pipe for agents in terminals; runs in the core | env, store, shared | Electron, ipc, other features |
| `src/main/pages` | The pages of the built-in browser (ADR-0004): their place in the window and what is done in them; runs in the app | shared, Electron, `browser/orders.ts` | store, ipc, other features |
| `src/main/ipc` | Connects features to the window; the only place that combines them | everything in main | renderer |
| `src/main/link` | The pipe between the app and the core, and the proof of both sides | env, shared, `patiently.ts`, types of ipc and of `browser/orders.ts` | Electron, features |
| `src/main/core.ts`, `control.ts` | Entry of the core (ADR-0003): state, terminals, agents; what the app asks of it | everything in main except the app | Electron, `app.ts`, `window.ts` |
| `src/main/machines` | Servers with Linux (ADR-0015): the connection by `ssh`, the core that is installed there, the way of every call, the names of environments, the state put together from all cores, and the orders of agents there for the built-in browser; runs in the app | env, link, shared, `patiently.ts`, types of ipc and of `browser/orders.ts` | Electron, features, store |
| `src/main/relay.ts` | Entry on a server: finds or starts the core there and passes messages between it and `ssh` | env, link, `background.ts`, `machines/talk.ts`, shared | Electron, features |
| `src/main/update` | New versions of the app (ADR-0013): looks for a release, downloads it and puts it in place, by a contract for every way the app can be installed. `helper.ts` is a program of its own that goes on after the end of the app | env, shared, `patiently.ts` | Electron, ipc, other features |
| `src/main/desktop` | What the window does only in Windows or only in Linux, behind the contract in `contract.ts` (ADR-0010) | shared, Electron | other modules |
| `src/main/app.ts`, `window.ts`, `frames.ts`, `first-show.ts`, `login.ts`, `background.ts`, `notices.ts`, `alerts.ts`, `slow.ts`, `language.ts`, `title-bar.ts`, `taskbar.ts`, `resources.ts`, `own-fetch.ts`, `updating.ts`, `index.ts` | The process with the window: starts the core, passes calls on, shows notifications of the system, closes the frames in which pages of agents run (ADR-0019) | desktop, link, env, update, machines, `ipc/connect.ts`, `ipc/web-picture.ts`, `pages`, types of `browser/orders.ts`, shared | other features, store |
| `src/preload` | The narrow bridge exposed to the window | shared, Electron | main, renderer |
| `src/renderer` | The interface in React | shared, the bridge | Node, Electron, main |
| `scripts` | Builds the package and installs it (ADR-0007), in Windows and on Linux by `platform-*.ts`; `machine.ts` packs the core for servers with every build, `setup.ts` and `setup.nsi` make the installer for Windows (ADR-0017), `start.ts` and `start.cs` the small program that its shortcuts start (ADR-0018); not a part of the app | Node, the system, `src/main/env/installation.ts`, `src/shared/texts/*/setup.ts` | the rest of src |

## Dependency rules
- `src/shared` imports nothing from Node, Electron, React or other modules (`shared-is-pure`)
- `src/renderer` reaches the system only through the bridge (`renderer-uses-bridge`)
- only `src/main/env` imports `node:child_process` (`processes-start-in-env`)
- features do not import the IPC layer (`features-below-ipc`)
- the SDK of Claude is used only in `src/main/agents/claude` and for browser tools (`provider-sdk-in-agent`)
- the name of an agent stands only in its own folder, its description and the dictionaries (`agents-by-capability`)
- no import cycles (`lint`, rule `noImportCycles`)
- by hand: the core starts programs of Windows only in `src/main/env/windows*.ts`, those of Linux as the computer itself in `src/main/env/linux*.ts`, those of WSL also in the rest of `env` and in `terminal/shells.ts`. Only the folder of an agent knows the places of its program inside of npm's packages (`bin/claude.exe`) and the commands it is given (`claude/status-line.ts`); Linux needs its own there

## Critical areas
Changes here need a review and tests of the failures:
- `src/main/accounts`: links and merges folders with the user's conversations; a mistake can lose them
- `src/main/ipc`, `src/preload`: the security boundary between untrusted content and the system
- `src/main/frames.ts`, `src/preload`, `src/renderer/chat/ShownPage.tsx`: scripts of agents run in the window; every layer of ADR-0019 has to hold by itself
- `src/main/link`: any program of the computer can open the pipe of the core
- `src/main/machines`, `src/main/relay.ts`, `src/main/env/ssh.ts`: a call that goes to the wrong computer changes or deletes files there, and a server is not trusted
- `src/main/update`, `src/main/env/installation.ts`, `scripts/setup.nsi`: replaces the folder of the installed app; a mistake can leave the user without it, and the uninstaller deletes folders

## Conventions an agent cannot infer from the code
- `src/main/env/installation.ts` is also run by the scripts of the package without a build, so it imports nothing but Node. For the same reason `src/shared/texts/*/setup.ts` imports only types.
- Libraries of the main process are built into its code. One with native parts has to be named in `scripts/outside.ts` (ADR-0018).
- A new version needs `version` in `package.json` and its description in `resources/whats-new.json`; a test compares them.
- A path is always native to its environment (`E:\x` or `/home/x`) together with an `EnvId`. Convert with `env/paths.ts`.
  The app also runs on Linux itself: `tests/app/core.e2e.ts` runs the built core on both, `tests/app/host-window.e2e.ts`
  the app with its window. What the window offers only in one of them, it asks of `renderer/host.ts`.
  What an environment is, is asked in `src/shared/env.ts` (`isHost`, `pathsOf`, `isWindows`, `distroOf`, `serverOf`): its name is not compared.
- A server is `ssh:<id>` for the window and `linux` for its own core. Only `machines/names.ts` translates. The core of this computer keeps such
  projects in its list and never opens them: whoever goes through all projects to do something there takes `ownProjects`.
- A new call needs its way in `machines/ways.ts`.
- In the styles a neighbour (`+`, `~`) is named by its class, never `+ *`, `+ span` or `+ li`: such a rule anywhere makes the browser work out a whole
  conversation anew with every part of an answer. `tests/renderer/styles.test.ts` looks for it.
- The default Claude profile means "`CLAUDE_CONFIG_DIR` is not set". Setting it to `~/.claude` breaks the login.
- Codex is the other way round: always name its profile in `CODEX_HOME`, also the default one. Without it Codex on
  Windows takes the user's own folder, whatever `USERPROFILE` says, and a test would work under the user's account.
- The app never answers the agents' "Do you trust this folder?" dialog; the user does.
- The input field of a terminal talks to the shell only at its prompt: the core writes the file `ask` into the run folder
  of the tab and presses a key no keyboard has; the shell answers with the file `answer-<number>` and the mark `K` (OSC 133).
  Requests are numbered, and the cursor is told by the texts before and after it: every shell counts signs differently.
- Bash draws its prompt again after every key of the app. The mark `E` comes before that, so the next `P` or `B` is no
  new prompt.
- A file is written in place and only by the tab that shows it (`saveFile`). The window sends the version it has read, and a
  file with another one stays as it is until the user decides.
- A pane of a split terminal is a tab with `paneOf`; the bar, the order of tabs and closing go by the tab in the bar.
- A new setting: a field of `Settings` with its default (what the app did before), the schema in `ipc/schemas.ts`, a line in
  `src/renderer/settings/pages.tsx` and its texts. A test fails for a setting without a place in the window.
- A page of the built-in browser is drawn above the interface, whatever its `z-index`. `renderer/browser/place.ts` takes it away
  while a menu or a dialog overlaps it; a new kind of layer must be known there.
- Icons of files are pictures of others in `resources/icons`, with their licences in `resources/licenses` (ADR-0006). Which
  file gets which one is only in `src/renderer/icons/types.ts`.
- The window loads nothing from the web: the session refuses it. What it needs from there comes through the app as a `data:` address (`ipc/web-picture.ts`).
  Whatever the app itself loads goes by `ownFetch` (`own-fetch.ts`) and never by `net.fetch`: that one uses the session of the window, which has no way out.
  Only the words for the spelling come through it, from the address Chromium has for them.
- Pictures of results stay in the core: a tool item has `images` there and only their number, `pictures`, in the window, which asks for each (`chatPicture`, `lookPicture`).
- No hooks or status-line commands are installed into the user's agent settings: they slow the agent down.
- Code and comments are in English. A text the user sees is only in the dictionaries `src/shared/texts/<language>`, English
  is their pattern. Read it with `t()` at the moment it is shown, never into a constant of a module: that would keep the
  language of the start. Proper names and settled words stay as they are: themes, levels of effort, modes of the agents.
