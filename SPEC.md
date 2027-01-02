# Equilibrium: specification

What the app has to do. How it is built is in `docs/architecture.md`, why in `docs/decisions`, the state of the work in `PROGRESS.md`.
Tests and commits may name the points by their letters.

## 1. What it is

A desktop app for Windows 11 and Linux: projects in a side panel, inside a project tabs with a terminal, a chat with a coding
agent or a browser.

What sets it apart:

1. **Every project has its own account.** Different projects work at the same time under different accounts of one provider. There
   is no global "current account".
2. **WSL is equal to Windows.** A project may lie inside WSL; the agent, git and the servers work there too.
3. **One conversation in two views.** A chat can go on in a terminal, and a terminal in a chat.
4. **It works without configuring.** Behaviour that not everybody likes can be changed in the settings.

### Not included

- Accounts and limits of agents other than Claude Code and Codex.
- macOS, a mobile version, a cloud, work in teams.
- Servers with another system than Linux; handing conversations over between computers, copying logins to a server.
- git worktree, rebase, and everything in git that throws work away: forced pushes, hard resets, deleting branches.
- A full code editor. The tab of a file has simple editing (F4), the rest is for an external editor.
- Suggestions of commands, a store of plugins.

## 2. Terms

| Term | Meaning |
|---|---|
| **Project** | A folder, its environment, its agent and account, and its tabs |
| **Environment** | The computer itself (Windows or Linux), one system of WSL, or a server |
| **Server** | A computer with Linux that the app reaches over SSH |
| **Account** | A login at a provider, kept in a profile of its own |
| **Profile** | The folder with the settings of an agent: `CLAUDE_CONFIG_DIR` for Claude Code, `CODEX_HOME` for Codex |
| **Conversation** | A session of an agent, kept by the agent itself |

A project has one environment. The agent, git and the file tree work in it. An ordinary terminal may use any shell.

## 3. Window

The projects are at the left, files and git at the right, the tabs between them. The panels can stand in any order around the work
area, both on one side too. They are dragged by their header, or the order is chosen in the settings. Both can be hidden.

### Toolbar

- **H1.** A narrow bar at the left edge of the window, whatever the order of the panels, also if they are hidden. Its signs are larger than others and
  each has its own colour.
  - At the top: projects (shows and hides the panel), the sessions of all projects (C10e), files and git. Files and git share a panel: the button of
    the one that is not shown brings it, that of the shown one hides the panel. Without a project both are switched off.
  - At the bottom, from above: about the app, updates, settings. A dot on the button of updates tells of a newer version.
  - What is open is marked by a ground and a line, not only by a colour.

### Title bar

The app draws its own. The window is moved by it; the three buttons at the right are drawn by Windows. There is no logo in it.

- **H2.** Lines of the active project changed since the last commit, `+225 −54`; a click opens git. New files that git does not know
  yet are not counted.
- **H3.** How many agents in all projects wait for an answer, work, or are busy in the background; a click opens the next one.
- **H4.** In the middle a search through projects, tabs, conversations and files, `Ctrl` + `P` (not done yet).

### Status bar

A thin line below the work area; it can be hidden in the settings.

- **R1.** At the left what belongs to the project: the branch with the number of commits to push and to pull (a click opens git) and
  the number of changed files (a click opens the diff).
- **R2.** At the right what belongs to the open tab. Chat and terminal: the time of the present or the last work, the folder of the
  terminal. File: line and column, encoding, line endings, language. The environment stands last: that of the terminal,
  otherwise that of the project.
- **R3.** In the middle: limits and context of the open chat or terminal (L1); a shell shows the limits of the account an agent in it would work under. Account and model are not here: they are below the input field and beside the tabs.

### Language of the interface

- **I1.** English by default, Russian can be chosen. The language changes at once and is remembered.
- **I2.** Proper names and settled words are the same in every language: themes, levels of effort, models, permission modes of the
  agents, shells, commands.
- **I3.** Texts of the user, the agents and other programs are not translated. Dates, numbers and durations follow the language.

## 4. Projects

- **P1.** Adding: choose a folder of the computer, or a system of WSL and a folder in it.
- **P1a. Creating.** "Create project…", the first entry of the "+" menu of the projects and of the menu of a group, asks for the system, the name and the place, and shows the
  path of the folder it will make. The place of the last created project is proposed, otherwise the folder around the last project of the list. On
  request the folder becomes a git repository. The project is added and opened. If the folder is there already, nothing changes in it, and the dialog
  offers to add it. What went wrong is said in the dialog, which stays open.
- **P2.** The card of a project is simple and has two rows. First: an icon two lines high, beside it the name and below that the path;
  if the path does not fit, its beginning and end are seen. Second: the sign of the provider and the bars of the active tab in one
  line, if the user wants them there, see L1. There are no tabs in the card. The environment (if it is WSL) is in the hint. Accounts are chosen for tabs, not in
  the menu of the project.
- **P3.** Icon: from the files of the project if one is found, otherwise a letter on a colour. Name and icon can be changed.
- **P4.** Label of a tab: the icon of its agent and the name, below them three bars, if the user wants them (L1). The active tab is lighter. The icon shows the
  state: it shimmers during the work and pales after it; what is urgent (a question, a permission, an error) takes its place.
- **P4a.** The corner of the project's icon shows what the agents of all its tabs do, the most urgent first: a pulsing yellow dot waits
  for an answer, the sign of work (C16a; at first a light that runs round eight small squares) works, a pulsing green dot has answered and the user has not looked yet, a still dot has work left
  in the background, a pause sign means that nobody works. The hint has the number of agents. Without agents there is no sign:
  commands in terminals do not count.
- **P5.** Changing the project does not stop its processes. A click shows the project or the tab at once, also while the core is busy. What takes longer says so with the sign of work and words: a conversation
  that is read, a terminal whose shell has written nothing yet, an agent that starts.
- **P6.** The order of projects and tabs is changed by dragging and remembered. The element follows the pointer, its neighbours make
  room; dropped above or below the list it becomes the first or the last. A tab can be renamed.
- **P6a. Groups.** Projects can be put into a group with a name, a sign and a colour. A group is a line that opens, with its projects
  below it; projects without a group stand below all groups. A project is in one group at most, groups are not nested. A group is made
  with the "+" button (marking projects at once) or from the menu of a project; a new project is added to it from its menu.
- **P6b.** A project gets into a group and out of it by dragging or by its menu. Dropped on a closed group it becomes the last one there;
  held above it, the group opens, and Esc puts everything back. Groups are moved by their line, with their projects.
- **P6c.** The line of a closed group shows at its right end what the agents of all its projects do: the signs of P4a, with a number if
  there are several. A click on the sign leads to the next such tab. The hint shows the projects and their signs. The line is
  marked if the open project is inside.
- **P6d.** Deleting a group leaves its projects in the list, without a group.
- **P6e. Inactive projects.** A project is made inactive by its menu or by dragging it to the section "Inactive" at the bottom. All that
  works in it is stopped (after a question, if there is something to stop); tabs, drafts and conversations stay. The section opens
  and has the same groups; the project keeps its own.
- **P6f.** An inactive project can only be brought back: by a click or by adding its folder again. It opens, and its tabs go on as after a
  restart of the app. The hint shows its tabs and what is in them: the last answer, a draft, a folder, an address.
- **P6g. Menus.** In all menus the entries are in groups with separators, and every entry has an icon. Long lists (groups, accounts,
  systems of WSL) open beside their entry: by pointing, a click or the right arrow.
- **P6h. The "+" menu above the tabs** begins with "Recent": the last three different things opened in this project, which are a session with its
  agent, account and view, a shell that is not the usual one, or a command. One click opens the same again. What is not there any more
  is left out, and without anything there is no such part.
  - Below it stand "Session with an agent…" (C22), "Terminal", the browser, "Open file…" and the commands of the project.
  - "Terminal" opens the usual shell of the project, which is named at its right; the other ones stand beside it.
  - Agents and accounts are chosen only in the window "Session". An ordinary terminal has none.
  - "Open file…" looks for a file of the project by its name or a part of its path, also in WSL. The arrows choose, `Enter` opens.
- **P6i. A project without tabs** has these entries as buttons, and its last conversations: a click goes on with one as it was left. No system of
  WSL is started to show them.
- **P6j. Narrow panel.** A button in the header of the panel leaves only the icons with their signs, which gives the middle more room. While the pointer is on it or the keys are in it, the panel
  opens over its neighbours; the icons stay under the pointer, for which the rows are mirrored at the right edge, and nothing else moves. It stays open for its menus and windows. The same button keeps it open. The choice is remembered.
- **P7.** Removing takes the project only out of the list. Files and conversations stay on the disk.
- **P8.** After a restart projects, tabs, arrangement and sessions come back, see "Restoring".

### Projects on a server

In work since 2026-12-31 (ADR-0015); `PROGRESS.md` says what is done.

- **R1. Adding a server.** The menu "Add project" has the group "Servers" with those that are known and "Add a server…". The dialog asks for the address: a name from
  `~/.ssh/config`, `user@host`, `user@host:port`, or a whole command such as `ssh -p 2222 -i key user@host`. Other options of a command are refused with a word
  that says where they belong. Below it: how to log in (automatic, key file, password) and a name.
- **R2. Connecting.** The window shows all steps (login, download of Node.js, copying, start), which are done, and of the present one how much of how much. An unknown server is asked about with its fingerprint; passwords, phrases of keys and codes are asked for in a window and never
  stored. The app sets the server up by itself, in the folder `.equilibrium` of the home folder and without administrator rights. Every failure says in plain words what is wrong and what helps.
- **R3.** Then a folder of the server is chosen, and it is a project like any other: terminals, chats, accounts, conversations, files, git and the browser. The agents, logins and conversations are those the
  user has there. The card, the status bar and the hints name the server. Codex logs in there with a code or, if the user chooses that beside the login, through the browser of this computer.
- **R4.** What needs a program or a folder of this computer is not offered there: opening in an editor, showing in the file manager.
- **R5. Without a connection** the agents go on. The projects stay in the list with a sign. While the app connects again, the tabs stay on the screen to be read, with a line that says so; nothing can be sent. It
  connects by itself if no question is needed for it, otherwise by a click. The user can stop that, and then the server stays alone until they connect it, also after a restart of the app. A server without an active
  project is not connected by itself. The menu of a project connects its server and disconnects it at any time. Without a connection it offers all that it does for other projects: looks, commands, removing and making inactive, the last two after a question that says what that ends. The server does it at the next connection. After that everything is there, nothing twice, and nothing that was typed is lost.
- **R6. After the end of the app** the agents on a server go on until their work is done. A setting ends them with the app instead.
- **R7.** Several servers at a time. A server belongs to one window at a time; another one can take it over, and the first one says so.
- **R8.** Work on a server is never ended without a question, also not by an update of the app: it waits for the end of the work, and a button ends it at once.
- **R9.** The browser of such a project stands on the server: `localhost` is that of the server.
- **R10.** The page "Servers" of the settings shows every server with its state, connects, disconnects and removes. Removing deletes nothing on the server; what runs there goes on or is ended, as the user
  chooses.

### Settings

- **N1.** All settings are in one window: categories at the left, above them a search through names, explanations and keys. It opens with
  `Ctrl` + `,` and with the gear, which is always in the lower left corner of the window, as in VS Code: it is the last button of the toolbar (H1).
- **N2.** A change works at once and is remembered. A changed setting is marked with a coloured line and has a "Reset" button.
- **N3.** Categories: general, appearance, chat, terminal, agents and accounts, browser, files and git, notifications, keyboard shortcuts (a
  list that cannot be changed).
- **N4. Behaviour that can be changed:**
  - General: the question before a chat or terminal is closed (always, only when it is busy, never), copying a selection at once, the
    panels and their sides, the language, how often to look for new versions (every day, every week, every month, never).
  - Chat, in groups with headings. Writing: sending with `Enter` or `Ctrl+Enter`, where a message goes that is sent during the work (C8).
    Answers: following the answer, folding actions, edits opened at once, thinking shown or left out, and opened at once. Chat style: see C16a. Past conversations: the search through their texts.
  - Terminal: the input field, the question before several lines are pasted, the systems of WSL in the "+" menu.
  - Agents and accounts: at the left every agent with its accounts and their states, at the right the chosen one.
    - An agent: where it is installed and in which version, "How to install" where it is missing; whether it is in the menus (one that is
      switched off disappears from menus and lists, its tabs and accounts stay); permissions, model and effort of its new chats ("everything
      without questions" only after a confirmation). Open chats keep theirs. Models are known after the first chat with the agent.
    - An account: state, limits, e-mail and plan, its name, the letters and the colour of its sign, "Log in", "Take off the list".
    - "Add…": an account with its login, a search for existing profiles, other agents by a name and a command.
    - Below: continuing sessions in terminals after a restart, the list of tasks, pictures and pages in chats (C28), where limits and context are shown (list of projects, tabs, open chat or terminal).
  - Browser: access of the agents, the built-in browser for links to `localhost`.
  - Files: the set of icons, diffs in one or two columns, wrapping of long lines, the view of Markdown files, the program for "Open in
    the editor".
- **N5. Notifications of the system** (off by default): an agent waits for an answer, an agent has finished. They come only while the window
  is not in focus; a click opens the tab.
- **N6. Sounds:** separately for "an agent asks" (an error too) and "an agent has finished". Several soft sounds of our own, a set of sixteen
  free ones (CC0), the sound of the system's notification, or none; volume and a button to listen. No sound for the tab the user looks
  at. Several events in a row give one sound, a question matters more.
- **N7. Taskbar** (Windows): a number on yellow while agents wait for an answer, otherwise on green: how many answers have not been read. A
  question also makes the button flash if the window is not in focus. Both can be switched off.

### About and updates

- **U1.** The toolbar opens two windows. "About": logo, name, version with its commit, the day it was published, copyright, licence, links to GitHub and to
  reporting a defect, the folder with the logs, and a button that leads to the updates. The logo is only here. "Updates": the installed version, what is
  known of a newer one and what can be done about it, and what is new in both.
- **U2.** "Check for updates" asks for the newest release on GitHub. The app also looks by itself, weekly without another choice, and says nothing if that
  fails. A dot on the button tells of a newer version.
- **U3.** A newer version is shown with its day, its size and what is new in it, sorted into new, better and fixed, in the language of the interface. The
  description is data of our own format, never a page.
- **U4.** Nothing is downloaded or installed without a click. "Postpone" takes the dot away until the next check; the window still shows the version.
- **U5.** "Update" shows the progress and can be cancelled. The file is checked by its size and sum. Too little space, a folder that cannot be changed or a damaged
  file are told, and the installed app stays as it is.
- **U6.** Then "Restart now", with a question first if agents or commands work, or "Later": the version gets into its place when the app is closed, but
  not when the computer is switched off: then it is still ready at the next start. The build before is kept beside it. A failure is told at the next start. After the restart everything comes back as after any other.
- **U7.** A package of Debian or Ubuntu is installed by the system, which asks for the password. A copy that cannot update itself leads to the page of the release.
- **U8.** Windows has an installer, for the user alone and without the rights of the administrator. It speaks the language of Windows, English or Russian, and offers the choice at its start. The
  app is then in the Start menu, on the desktop if wanted, and in the list of installed apps, which follows its updates. Installing over an older version keeps the projects and settings; an open app and
  a folder with other files are never touched. Uninstalling asks whether the projects and settings go, too; without a tick they stay. The zip stays for those who want a folder only.

### Start

- **U9.** In Windows a small window with the logo, the name and the moving sign of work is there at once when the app is started by a shortcut, also while a slow disk still reads the app. It is always
  dark and goes away when the window of the app comes. An app that is open already comes to the front without it. Shortcuts to the app from before, also those pinned to the taskbar, get it by themselves.

### Restoring

It is the cornerstone of the app and works in the same way after an ordinary end and after a failure: of the app, of the power, of a
process that was killed.

- **V1.** All projects come back, all tabs in their order, the active tab of every project, the arrangement and the size of the window.
- **V2.** A terminal opens in the folder where it was, not in that of the project. If the folder is gone, it opens in that of the project.
- **V3.** Interrupted sessions of agents go on by themselves: a chat joins its conversation, a tab with an agent runs `claude --resume` or
  `codex resume` under its account. For terminals this can be switched off: then the command is typed in and waits for `Enter`. An
  answer that was cut off does not go on by itself: the agent waits for a message.
- **V4.** Servers and other commands are not started by themselves, they have a "Start" button.
- **V5.** The app does not keep the output of terminals or the texts of chats: the agent has the history. Unsent text in a chat and unsaved
  edits of files are kept.
- **V6.** All this is saved during the work and not only at the end. After a failure the app says that the last run ended with a crash and
  that the sessions are back.
- **V7.** If only the window has crashed, it opens again, while terminals and agents go on.
- **V8.** The previous good copy of the state is kept. If the main file is damaged, the app takes the copy and says so.
- **V9.** If the whole app has crashed, terminals and agents go on without it, and the next start joins them. If it is not started, they end
  half an hour after the last work. An ordinary end closes everything.

## 5. Terminal

- **T1.** The "+" menu shows, beside "Terminal", PowerShell, cmd, Git Bash and all installed systems of WSL; on Linux the shells of the user. Service systems can
  be hidden. In projects of WSL cmd is not offered: it cannot work in such folders.
- **T2.** A terminal opens in the folder of the project; paths are converted between Windows and WSL.
- **T3.** Full-screen programs, 24-bit colour, mouse, all alphabets, resizing without damage to the screen.
- **T4. Clipboard:**
  - `Ctrl+C` copies if there is a selection, otherwise it interrupts the command. `Ctrl+V` pastes.
  - The keys work in every keyboard layout: the physical key counts, not the letter.
  - A selection made with the mouse is copied at once, with a short notice. This can be switched off.
  - Selecting with the mouse, a double and a triple click. `Shift` + mouse selects also when a program uses the mouse.
  - A program in the terminal may write to the clipboard (OSC 52), but not read it. One on a server (R3) may do neither.
  - Before several lines are pasted into an ordinary shell the app asks. The input field (T8) does not ask: it runs nothing without Enter.
- **T5. Pictures:** if the clipboard holds a picture, `Ctrl+V` saves it to a temporary PNG and types a path that the environment of the tab
  understands, in WSL one like `/mnt/c/…`. Dropped files work in the same way.
- **T6.** Search in the output, links and paths of files that can be clicked.
- **T7.** A tab is divided into panes to the right and down. The mouse changes their size; panes, their folders and agents come back after a
  restart.
- **T8. The input field** at the bottom: several lines, mouse, selection, history. It works in PowerShell and bash. While a program or an agent
  runs, the field is hidden and the keys go to it directly. It can be switched off.
  - It begins with the real prompt of the shell and its folder, as in an ordinary terminal.
  - The prompt comes from the shell with its colours, so the settings of the user are seen too: the branch, venv, an own `PS1`.
  - After `cd` and every command the prompt is renewed. In the output a command stays with its own prompt.
- **T9. Blocks of commands** for PowerShell and bash: their borders, the exit code, the time, "copy the output".

### Commands of a project

- **T10.** A project keeps commands: name, environment, folder, command line. For example `npm run dev` in WSL.
- **T11.** Every command works in a tab of its own and has "Start", "Stop" and "Restart".
- **T12.** Stopping ends the whole tree of processes, inside WSL too.
- **T13.** An address `localhost:port` in the output opens in the built-in browser with one click.

## 6. Chat

- **C1.** A chat works through the agent the user has installed, in the environment of the project. Rules, skills, MCP and memory come from the
  usual settings of the agent.
- **C2.** The answer appears while it is made. Markdown, highlighted code, tables, a button to copy.
- **C3.** The actions of the agent are folded cards: command, reading, edit (with a diff), search, subtask. While the agent works they come one by
  one; after its answer those in a row become one line such as "12 actions: 9 commands, 2 edits, 1 reading" with the number of failed
  ones. Questions, plans, waiting and refused permissions are never hidden there.
- **C4. Permissions:** a card with what exactly the agent wants to do, and the buttons "Allow", "Always for this", "Refuse" with a comment. Without
  an answer the action is not done. "Full access" of Codex holds at once, also in the middle of an answer: what waits for a permission then is allowed this one time and stays
  visible as allowed. Questions that only the user can answer are still asked, and side questions (C18a) still get no permissions. A stricter mode of Codex begins with the next message.
- **C5.** Questions of the agent are shown with their choices.
- **C6. Input:** pictures from the clipboard, dropped files, `@` to choose a file, `/` for commands and skills.
  - `↑` in an empty field brings back the messages sent in this chat, one after another, `↓` goes back to the empty field. In a text of the user the arrows only move.
    The keys reach the part of the conversation that is loaded (C10a).
  - A part of an answer that is selected gets the button "Quote": it stands in the field as a quote, and the user writes on below it.
  - `Ctrl` + `S` or the button puts the text of the field aside, one for every chat, and takes it back. If the field has a text, too, the two are
    exchanged. It is there after a restart.
- **C7.** Model, effort and permission mode are chosen below the input field. Levels have the names the agent gives them, untranslated. What a new chat begins with
  is said in the settings of the agent (N4).
- **C8.** The answer can be stopped. A message sent during the work goes into the running answer, as in a terminal: Claude Code and Codex take it at
  their next step. A setting lets it wait in a queue until the answer has ended instead; then a link at the message sends it into the answer after all.
  For an agent that cannot do so it waits in any case, and the button for sending says so. Commands wait, too.
  - A message comes into the conversation when the agent has taken it. Until then it stands at the input field with the sign of work and the links "Send now" and "Change"; the second puts it back into
    the field. The only one that waits stands in the field itself, as long as nothing else is written there, otherwise in a line above it. In the settings it can stand there always, or in the conversation.
- **C9.** Every text in a chat can be selected and copied, also code and output.
- **C10.** A list of past conversations with a search by name, folder, branch and number: the page "Resume" of the window "Session" (C22). For
  one project it opens from a project without tabs, a button in an empty chat and `/resume`. From a chat a conversation opens in the same tab,
  and the list shows only those of the agent of this chat. The size of a conversation does not matter. If one does not open, the
  reason and other ways are shown in the chat.
- **C10a.** A conversation opens with what was said after it was compacted last. Older messages are loaded by scrolling up or by a button, part by
  part up to the beginning; what the user reads stays in its place.
- **C10b.** The magnifier of a conversation in the list (or "View" in its menu) shows it in a large window above the list, only for reading. No
  agent is started and no limits are used.
  - It looks like a chat, opens at the last messages and loads older ones by scrolling up.
  - Every message has its time, and a line with the date stands between days. Where the agent has not written a time, there is none.
  - The top shows what is known: project, folder, agent and model, accounts, branch, beginning, size.
  - `Ctrl` + `F` searches in what is shown, arrows lead to the neighbours in the list; "Continue" and "Hand over" stand beside them. `Esc`
    leads back to the same place in the list.
- **C10c.** Every conversation has its actions in its own row. The first line shows the agent, the title and the actions, the second one the project, always
  the folder, the branch and the time.
  - "Chat" and "Terminal" go on with it at once, under its usual account, and come when the row is pointed at, chosen or reached by the keyboard. An agent
    that cannot go on in a terminal has only "Chat". The view it had last is marked.
  - One that is open in a tab has only "Show the tab", which can always be seen.
  - The magnifier and the menu stand beside them. Every button of a row changes when it is pointed at, also in the chosen row, and nothing moves.
  - A click beside the buttons chooses a conversation; `Enter`, a double click or the button below the list goes on with it. Another account or agent chosen
    below the list counts for the chosen conversation, also for the buttons of its row. Below the list stand its account, and whether it
  opens as a chat or in a terminal: as it was when its tab was closed last, and any other account of the agent can be chosen, also if
  it is open in a tab. Of one that is open the button says "Show the tab", and it stays a chat or a terminal. If the agent was started
  by hand in a terminal, the app asks to close that tab first. Nothing has to be copied: the conversations of a project are common
  to all accounts of the agent (A8).
- **C10d.** The menu of a conversation, or another agent chosen below the list, hands it over by a file `HANDOFF.md`. This is a page of the same
  window with a way back to the list. The user chooses the project, the agent and the account that get the work, who writes the
  file, and may add what matters next. It is written by one of two:
  - the app: at once, without asking an agent, so also when the limits are used up. The file holds the tasks, the summary of the last
    compacting, messages and actions in short. It says where older messages were left out. Codex keeps no list of tasks in a
    conversation, so its tasks get there only while it is open in a chat;
  - the agent of the conversation under a chosen account: goal, state, decisions and their reasons, dead ends, open problems, next steps, how
    to check. The conversation itself does not change. This uses limits and can be cancelled: then neither a file nor a tab is left.

  A file that exists is not overwritten, the new one gets a number. A new chat opens with a request to read the file in its input
  field; the user sends it.
- **C10e.** The clock in the toolbar opens the same list for all projects and agents, also for folders that are no projects. Project and agent are
  chosen above the list. If the folder is no project yet, the app offers to add it and goes on there.
- **C10f.** From its menu a conversation can be renamed, archived and brought back, deleted for good (after a question), and its number copied. Name and
  archive are those of the agents themselves. One that is open in a tab is neither deleted nor archived.
- **C10g.** Pointing at a message in a chat, the user's or the agent's, shows the day, the time and the copy button in one line below it; where and when is a part of the look (C16a). At the left
  there is only the sign of work.
- **C10h.** The list of all conversations opens at once as it was found last and is renewed then. Only changed files are read again. Without an open
  list nothing is searched.
  - Above it stand the systems: the computer and every WSL that is not hidden in the settings, each with a tick, the number found and its
    state.
  - The computer and all running systems of WSL are searched by themselves. One that does not run is started only by its button; until then
    what was found before is shown, with its time.
  - The search can be paused, continued and begun anew. If not everything is shown, the list says which systems are not finished.
  - The remembered list is only for showing. Renaming, archiving, deleting, viewing and handing over work with the file of the conversation.
- **C10i.** The same search finds a conversation by words of its messages. A quote with the found words is shown below it, and the number of such
  messages.
  - A part of a word from three letters on is enough, case does not matter. Several words have to be in one message.
  - Messages are read into an index once, then only what is new. Commands, output of programs and service records are not read.
  - The search can be switched off, which deletes the index. The settings show its size and can build it anew.
- **C11.** Limits and context of a chat are shown in the middle of the status bar (R3); in the chat below the input field if the user wants that or has hidden the status bar.
- **C12–C15.** See "Chat and terminal".
- **C16.** While the agent works, a line at the end of the conversation says so: a word with a light running through it, the time since the message, and that Esc stops. It follows the last words, and while
  the user reads something earlier it stays above the field. After the answer "Worked for 1m 27s · 12:04" stays there, also in conversations from files as far as their times are known. The time is that from the
  message to the last thing the agent did, with all waiting; a message that went into the work does not begin a new one. A click on the line hides the actions and thoughts of this answer, never its words.
- **C16b.** By choice a sign turns instead: beside the message until the answer begins, then beside the last thing it does or writes, in the
  middle of its line. It is the one at the icons of projects (P4a), a little larger and on a plate. The usual model and effort are marked with a star.
- **C16a.** The look of a chat is chosen in the settings, group "Chat style": place (right, left, whole width), look (block, block with a strip, only the colour of the text, bubble) and colour of the user's
  messages; what stands around opened actions (thin frame, line at the left, nothing, cards); the part with the input field (footer over the whole width, footer with a field, only a line, block with a frame);
  time and the button to copy (with the pointer at the left or right, always); limits (bars with names, bars, numbers, in the chat); distances, size of the text; where a message waits (C8). Every change holds at once.
  - Colours of the text: headings and heads of tables, bold and italic words, code, numbers of lists and quotes in colours of their own, or everything in one. They can be read on every theme.
  - The line with the time or the sign at the left (C16, C16b), and the sign of work for all places: squares with a light, a ring, running balls. All are equally large.
  - The width by a slider: from 20 % narrower than the usual one to 90 % of the window. In a small window it is never narrower than the room there is for the usual one.
  - At first: messages over the whole width, blue with a strip; opened actions with a line; a footer; bars; a tight column; coloured text; the line with the time.
  - Actions and thoughts are quiet lines without frames, with an arrow behind the words; a click opens them downwards. What the agent tells the user between its
    actions is no thought, also where its model sends it as one: it stands there as text.
  - Day, time and the button to copy come below a message, as "5 Nov, 11:25" and the button behind it. They move nothing, and the keys reach them. Links are blue with a thin line.
- **C17.** After a change of the account a note stays in the conversation: from which to which, when, and that the session is the same. It lives while
  the chat is open.
- **C18.** `/status` and `/usage` open a panel above the input field: limits with their resets, context, use of the session; version, session,
  folder, account, model, MCP servers. `Esc` closes it and does not stop the answer.
- **C18a.** `/btw question` (in Codex also `/side`) asks the agent beside its work: the answer comes in such a panel, the work goes on, nothing gets
  into the conversation. The next `/btw` with the panel open continues it. Every answer has a copy button.
- **C19.** The list of tasks the agent keeps for itself is a panel above the input field. It folds into a line with the present task; the cross closes
  it until the list changes. A finished list goes with the next message, an unfinished one stays.
- **C20.** `Ctrl` + `F` searches in the conversation: matches are marked and counted, `Enter`, `F3` and `Shift` lead on and back, `Esc` closes. Only what
  is seen is searched, and folded thinking.
- **C21.** What the agent does in the background is a panel above the input field: subagents and commands whose end it does not wait for, each with its
  time, last action, tokens if known, and "Stop". If the answer is ready and something still runs, the tab has a dot and the title bar a
  ring with the number of such agents; closing the tab asks first.

- **C27. Pictures** (ADR-0019). Those an action has given back, such as screenshots, stand small below it, also while it is folded. A click shows one large.
  - A picture that the answer names by a file is shown in its place. The app keeps a copy, so it stays as it was when the file changes or goes. The copy goes with the conversation; all
    copies together have at most 500 MB.
  - One with an address of the web is loaded only by a click, as its server learns of that. Before, the site and the words of the picture are shown.
  - The same is seen in a conversation that is only looked at (C10b) and in projects on a server.
- **C28. What agents show by themselves.** In chats agents have two tools: one shows a picture from a file, the other one a small page with scripts, such as a chart, a diagram or a table to sort. Both are there
  again after a restart.
  - A page has the colours and the font of the chat. It runs in a closed frame: no network, no files, no way to the app or to other pages. It runs only while it is in sight, cannot hold up the window and does not take the
    keys from the message field; one that keeps trying is stopped and has a button to start again.
  - A setting takes the tools away.
  - A button at the page opens it in a tab of its own, as large as the tab. It stays there when the conversation is deleted and after a restart; the same page opens only once in a project.
- **C30. Diagrams** (ADR-0020). A block of code of the kind `mermaid` in an answer or in a Markdown file is drawn as a diagram in the colours of the theme, in the closed frame of C28. Buttons show the code, copy it, and show the
  diagram large. While the answer grows, and when the diagram has a mistake, is too large or does not come in time, the code is shown, in the last cases with a line that says why.
- **C29. Marks on pictures.** A pencil at a picture in the message field, and a button at one shown large, open a window to draw on it: arrow, frame, pencil, text and numbers in four colours, undo and redo. In
  the field the marked picture takes the place of the other, and its marks can be changed until the message is sent. From the conversation a new picture goes into the field. The original is never changed.
  Moving pictures (GIF, WebP) cannot be marked.

### Chat and terminal

- **C12.** "Continue in the terminal" ends the process of the chat and opens the same conversation in a terminal tab.
- **C13.** "Continue in the chat" does the opposite.
- **C14.** A conversation is open in one place at a time. The app does not start a second process for it.
- **C22. The window "Session"** is the one place where work with an agent begins or goes on. Its page "New" lists every agent with each of its
  accounts in the system of the project:
  - Beside them stand the limits and what is to be known: ready, not logged in, not installed, limit reached until a time, or that the system
    of WSL is not running; it is not started only for this. The states known last are shown at once and are renewed then.
  - What is missing can be done there: "Log in" opens the login of this account, "How to install" the page of the maker, "Add an account…" asks
    for agent and name and goes on with the login.
  - A line above the tab of such a login says which session comes after it. When the agent is logged in, the session opens in the place of
    this tab; if the user is in another tab then, it opens when they come back. "Cancel" leaves only the login, and so does the end of the
    app. Where the end of the login is not seen, "I have logged in" asks the agent again.
  - A session opens as a chat or in a terminal: two radio buttons beside the button that opens it, which is the only one with the accent
    colour. The window begins with the last choice in this project, so `Enter` repeats it.
  - The window is as high as its content, so the buttons stand right below a short list; a long list scrolls. Its upper edge stays in its place
    from page to page.
- **C23. The choice below the input field** shows at the left the agents and their accounts with their limits or what is missing, at the right models and efforts of the present one.
  - Another account takes over with one click while the agent rests. While it works, the user chooses between "After this answer" and "Stop and switch".
    What waits is named above the input field and can be cancelled. It waits for work in the background, too. The agent begins with nothing
    new meanwhile: messages in the queue, and those the user writes while it waits, go to the next account, or to this one after "Cancel".
  - "Log in", "Add an account…" and "Refresh limits" are there; after the login this chat goes on under that account.
- **C24a.** When a limit has stopped an agent and the chat has moved to another account or agent, it asks whether to go on. One click sends the agent a message that says so; any other message
  takes the question away.
- **C25. Several agents in one chat** (ADR-0014). Another agent takes a chat over in the same tab, by the choice below the input field or by the card of a used up limit.
  - Before the change the app says what the next agent gets: with the next message of the user a shortened record of the chat, 60 000 letters at most. An agent that was in
    the chat before goes on with its own part and gets only what was said since. The message shows the record folded. A command (`/…`) goes without it, and the record follows
    with the next message. If the agent fails before it has answered, the next message brings the record again.
  - Of an agent that was not in this chat the app says so, and a button leads to what it has talked about in the project: to its open tab, or to the list of its conversations.
  - A line names who goes on. Older parts are read when the user scrolls up; one that cannot be read, also the last one, leaves a note in its place.
    If the conversation of an agent that comes back is gone, it begins a new one and gets the record of the whole chat.
  - The chat stays one after its tab was closed and after a start of the app: one entry in the list, by its last part. The search finds it by words of all parts. Without its last part, or
    in a list of one agent only, the other parts stand for themselves. Deleting names all of its conversations and deletes them; renaming and the archive are for the last part.
    If the agent of the last part cannot delete, nothing is deleted; if that of an older one cannot, its conversation stays for itself, and the app says so.
  - A terminal takes only the part of the present agent; back in a chat, all is there again. As long as the agent has not got the record, the chat cannot move there.
  - An agent that was only chosen and got nothing leaves no part behind. As long as nothing was said, the chat simply becomes one with the other agent.
- **C24.** If the agent of a chat is not installed, or its account has lost its login, a card below the conversation says so and offers "How to install" or "Log in". After
  the login the chat goes on; if the command of the login fails, its tab stays open. An agent without accounts (OpenCode, own ones) says in its own words what it needs.
- **C26.** Only one program can work with a conversation of Codex. If another one has it open, the chat says which and what to do: another tab of the app, a program by its name
  (Visual Studio Code, a terminal), or Codex itself, which keeps a conversation for about a minute after its terminal was closed. If that cannot be found out in a few
  seconds, the same is said without a name. "Start again" goes on after its end.
- **C15.** After every continuation the number of the conversation is taken from the answer of the agent, not from the app's memory: the agent may
  make a copy with a new number.

## 7. Accounts

- **A1.** Accounts are added to one list: provider, name, environment. Their number is not limited. Each has a sign of letters and a colour, which the user can
  change. It is the same everywhere; tabs show it if the agent has several accounts in this system.
- **A2.** The agent itself does the login in its usual way in a terminal: in a tab on the way to a session, in a window of its own from the settings, where no
  project is needed and nothing is left of it afterwards. The app does not read, copy or store passwords or tokens.
- **A3.** Existing profiles (`~/.claude`, `~/.claude-*`, `~/.codex`, also inside WSL) are connected without a new login.
- **A4.** A login in Windows and one in a system of WSL are different profiles. The same account may be connected in both.
- **A5.** The account is chosen for a session: in the window "Session" (C22) when it begins or goes on, and for an open one as in "Changing the
  account". Without a choice it works under the usual account of the project: the main profile of its environment, or the first one in the list.
- **A6.** An ordinary terminal has no choice of an account. `claude` and `codex` typed by hand there run under the usual account of the project. Both may
  work in one project at once.
- **A7.** Existing profiles go on working outside of the app.

### Changing the account

1. In a chat one button below the input field names agent, account, model and effort and opens the choice of them (C23). In a terminal with an agent
   the button beside the tabs names agent and account; it opens the window "Session" for this terminal, where another agent can get the
   work by a file, too. The menu of the tab and the status bar have no accounts.
2. If the agent works, the app offers to wait for the end of the answer (only in a chat) or to stop now.
3. The processes of the agent of this tab end. Servers and ordinary terminals go on.
4. The same conversation opens under the new account and goes on from the same place.

When a limit is used up, the chat shows a card "Limit used up until 17:00" with buttons for the other accounts and what is left of their limits. One click
does steps 3 and 4. Other agents that are ready stand there too (C25).

### Common conversations

- **A8.** The conversations and the memory of a project are common to all accounts of an environment. For Claude Code the folder
  `projects/<project>` of the second profile is a link (a junction) to that of the first, for Codex the whole folder `sessions`.
- **A9.** If both profiles already have conversations of the project, the app shows what will be merged and makes a backup first.
- **A10.** Removing a profile first removes the links, so that no real conversation is deleted.
- **A11.** Common rules (`CLAUDE.md`) and skills are connected to new profiles.

## 8. Limits

- **L1a.** Below the icon of a project stand two thin bars, equally thick, as soon as a limit of an account is half used under which an agent is open there: the fullest short limit
  (green) and the fullest long one (blue), yellow from 75 %, red from 90 %. All numbers, accounts and times are in the hint. Below the half there is nothing.
  The limits of all accounts with an open agent are read again about every five minutes, from the same source as `/usage`.
- **L1.** The card of a project can show three bars for its active tab, always in one order: the limit of five hours (green), of the week (blue), the
  context (magenta), each with its number. Account and time of the reset are in the hint. The same bars without numbers can stand below the name
  of every tab, those with numbers stand in the middle of the status bar for the open chat or terminal (C11). Each place is chosen in the settings; in the list of projects and on tabs they are
  off at first. Without the bars the sign of the provider stands before the path of the project. The signs of the providers have the form of their real ones. The choice of an account always shows them.
- **L2.** The colour changes near the limit, at 75 % and 90 %. A limit of another length than five hours or a week is called by its length.
- **L3.** Sources for Claude Code:

| Source | When | Format |
|---|---|---|
| `/usage` through `claude -p` | at the start, by a button, with the list of accounts, at most once in 5 minutes | 0–100, time as ISO 8601 |
| `rate_limit_event` | during a chat | 0–1, Unix time |
| `statusLine` | an agent in a terminal | 0–100, Unix time |

- **L4.** Source for Codex: `account/rateLimits/read` and the notifications `account/rateLimits/updated` of `codex app-server`. The context of Codex in
  a terminal comes in the title of the window; the app switches this on by a parameter and does not change files of settings.
- **L5.** All values are brought to one form. Without fresh data the last ones are shown, paler, with their time in the hint.
- **L6.** `statusLine` is connected only by a parameter. An own status line of the user stays; in Windows the context of the agent in a terminal is
  not shown then.
- **L7.** The app installs no hooks that run after answers or actions of an agent: they slow it down.

## 9. Files and git

- **F1.** The file tree follows `.gitignore`. The colour of a name shows its git status, an icon the kind of file or folder, as in the IDEs of JetBrains.
  The set of icons is chosen in the settings. Files of nested repositories have no status.
- **F2.** A click opens a file with highlighting; pictures are shown as pictures. "Open in the editor" and "Show in the file manager". Markdown is shown
  formatted, a switch shows the source; links in it and in answers open files in tabs.
- **F3.** A file can be dragged into a chat or a terminal.
- **F4.** A text file can be edited in its tab: "Edit", `Ctrl+S`, a mark for unsaved changes. Encoding mark and line endings stay. If the file has changed
  on the disk meanwhile, the app asks before writing, and before a tab with unsaved changes is closed. Files over 1 MB, binary ones,
  pictures and text that is not UTF-8 cannot be edited.
- **F5. Keys of the editor** are those of VS Code. `Tab` and `Shift+Tab` move lines, the focus stays in the text; `Ctrl+M` lets `Tab` go to the next
  element. Search and replace, go to line, comment, move, copy and delete lines. The whole list is in the settings. There are no several
  cursors.
- **G1.** The branch of the active project is shown and follows changes from outside.
- **G2.** Uncommitted changes, the list of commits and the diff of each.
- **G3.** Diffs in one or two columns, highlighted, in the colours of the theme.
- **G4.** Changing the local branch. If git refuses because of uncommitted changes, its message is shown. There is no forced change.
- **G5.** If an agent works in the project, the app warns before the branch is changed. The same holds for Pull, Merge and Stash.
- **G6. What the app never does:** it forces nothing, skips no hook, deletes no branch and no lock, and changes no settings of git. What git says reaches the user as it is (ADR-0021).
- **G7. Branches.** A menu with a search shows those of this computer and those of the servers as a tree by the parts of their names. A branch of a server is taken over by going to it. New ones begin at the
  commit that is shown.
- **G8. Fetch, Pull, Push** with the numbers of commits that wait on both sides. Pull only goes forward. Before a push a window shows the commits that go, and exactly those are sent. What takes long can be stopped.
- **G9. Changes** are a tree or a list with check boxes: what is ticked goes into the next commit, whoever has ticked it. Message, Commit, Commit and Push. The last commit can be amended as long as it is on no server.
  The message that is being written stays until the commit has been made.
- **G10. Commits** are a list with the lines of the branches, their names, a mark for those no server has, and a search in the whole history. A chosen one shows its message and its files.
- **G11. Merge, Stash, Stash pop, Undo last commit.** A merge with conflicts names the files and can be aborted; the conflicts are solved by an agent or an editor. Undo keeps the changes, and a commit that is on a server
  is not undone.
- **G12. A message by the agent.** On a click the agent of the chat used last writes the message of the commit, beside its conversation. It can be changed and never goes by itself.
- **G13. Pull requests** only through a window that shows everything first: branches, commits, files, title and description. If anything has changed meanwhile, nothing is sent and the window shows what. Without `gh` the page of
  GitHub opens with the same words.
- **G14. Logins.** The app asks for none and keeps none. What git can do in a terminal without a question works here; otherwise the app says how to log in once.

## 10. Browser

- **B1.** A tab with Chromium: address, back, forward, reload, developer tools.
- **B2.** The agent works with the tab the user sees, without extensions or another browser.
- **B3.** An agent can open an address, read the page, take a picture, click, type, scroll, run JavaScript, see the console and network requests, and set
  the size of the screen.
- **B4.** On `localhost` and `127.0.0.1` the agent acts by itself. Another site needs a permission at the first access: once, or always for this site in
  the project. So does a frame of another site as soon as an action touches it or what is nested in it. Until then the agent learns only
  the name of the site.
- **B5.** It is seen when an agent drives the browser. "Take over" stops it at once and until the next message of the user. In a terminal a message is
  `Enter` after typed text. After the answer of the agent the page belongs to the user again: its questions (`confirm`) go to them.
- **B6.** The data of the browser are apart from other browsers and apart for every project.
- **B7.** Servers inside WSL open by `localhost`. Windows provides this; if it has stopped doing so, the app gives a hint.
- **B8.** Claude Code and Codex have the browser in chats and in terminals, also when started by hand. Other agents have it only in chats.
- **B9.** The agent works with the tab the user sees, otherwise with the one used last in the project. If there is none, a new one opens, and the user
  stays where they are. A hidden page and a minimised window do not hinder the agent.
- **B10.** Sites allowed for good are listed in the window "Name and icon" of the project and removed there. While an agent waits for a permission, its
  tab shows that an answer is needed.
- **B11.** A link to `localhost` from a chat or a terminal opens in the built-in browser, others in the usual one. If the server is open in a tab already,
  that tab is shown.
- **B12.** The settings switch off the built-in browser for such links and the access of the agents.
- **B13. An element for the chat.** A button in the bar lets the user choose elements of the page: the page stands still, the element under the pointer has a frame with
  its name and size, a click opens a note, `Enter` adds it, and the next one can be chosen. A picture of the element, the note, its path, size, role and text go into the field of the
  chat that was seen last in the project, numbered; nothing is sent by itself. The wheel moves the page, `Esc` ends choosing, also another page and an agent that needs this one. The
  page does not learn of it. What is typed into fields is never told, nor a password in an address; the text of the page stands only in a quote. Of a frame of another site only
  the frame itself can be chosen.
- **B14.** A camera in the bar takes what is seen of the page into the field of the chat that was seen last, where it can be marked (C29).

## 11. Themes

- **S1.** One theme rules the interface, the terminal, the highlighting and the diffs.
- **S1a.** Scroll bars are thin and quiet everywhere, also in terminals, and become a little wider and brighter under the pointer. The place where the mouse catches them is wider than what is seen.
- **S2.** Dark by default. Two dark and two light themes, and "as in the system".
- **S3.** The theme changes at once.
- **S4. Font:** family and size separately for the interface with the side panels, chats, terminals and the editor. Until one is chosen, chats follow the
  interface and terminals the code. Line height of the terminal.
- **S4a. Quick change of the size:** `Ctrl` + mouse wheel, `Ctrl` + `+` and `Ctrl` + `-` change the size by 1, `Ctrl` + `0` brings back the usual one.
  - Only what is under the mouse pointer changes: interface, chat, terminal or editor. There is no common zoom. If the pointer is outside of the
    window, the keys change the part with the focus.
  - Above a page of the built-in browser the same keys zoom the page.
  - It works in every layout and with the number pad. The terminal does not get these keys. The size is remembered.
- **S5. Colours:** background, text, accent, selection, cursor and the 16 colours of the terminal. Changes are seen at once.
- **S6.** A changed built-in theme becomes a copy, the original can always be brought back. A theme is a JSON file.

## 12. Data and safety

The app keeps only what is its own in `%APPDATA%\Equilibrium` (`~/.config/Equilibrium`): projects, tabs, arrangement, the list of profiles, permissions
of sites, the last limits, unsaved edits. The conversations are files of the agents. Beside them there are only the remembered list (C10h) and the
index for the search (C10i), which both can be built anew at any time, and the copies of shown pictures (C27).

- The window has no access to Node; all calls go through a checked IPC.
- Pages of the built-in browser are isolated and cannot reach the IPC.
- Answers of agents, output of terminals and pages are not trusted: HTML in them is not run. Only a page an agent shows on purpose runs, in the closed frame of C28.
- The MCP server of the browser accepts only agents the app has started, and is bound to their project.

## 13. It is good when

1. Project A under one account and project B under another answer at the same time, and changing the account in A does not interrupt B.
2. After a limit is used up, the conversation goes on under another account with one click and its whole history.
3. In a project inside WSL chat, terminal, git, file tree and a server in its own tab work.
4. The agent opens this server in the built-in browser, clicks a button and sees an error in the console.
5. A conversation begun in a chat goes on in a terminal and comes back without a lost message.
6. A screenshot from the clipboard gets into a chat, a terminal of Windows and one of WSL.
7. Copying and pasting work in every keyboard layout.
8. After a restart and after a crash projects and tabs are there, terminals are open in their folders, conversations go on.
9. The limits in the card are those of `/usage`.
