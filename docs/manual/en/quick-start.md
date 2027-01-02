# Quick start

[Contents](README.md) · Next: [The window and projects](projects.md)

Ten minutes from the first start to an agent that works in your project.

## Before you begin

You need the app itself. On Windows download the file that ends with `-setup.exe` from the page of the [releases](https://github.com/MonstreX/equilibrium/releases), start it and choose the language; for Linux see the
[README](../../../README.md#installing). And you need at least one agent:

- [Claude Code](https://code.claude.com/docs/en/setup)
- [Codex](https://developers.openai.com/codex/cli)
- [OpenCode](https://opencode.ai/docs/)

Install it in the system where the project is. For a project inside WSL that is the Linux system: an agent installed in Windows is not found there.
[Git](https://git-scm.com) is not required, but without it you see no branches and changes.

## 1. Choose the language

Press `Ctrl` + `,` or the gear in the lower left corner. **Language** is the first setting on the page **General**. It changes at once.

## 2. Add a project

Press `+` above the list of projects.

- **Create project…** makes a new folder, with a git repository if you like.
- **Add an existing folder** takes one of this computer. Below it stand your WSL systems with their own folders.
- **Add a server…** opens a folder of a server over SSH, see [Projects on a server](servers.md).

The project appears in the list and opens. Nothing in its folder changes.

## 3. Open a session

A project without tabs offers buttons. Press **Session with an agent…** The same entry is in the `+` menu beside the tabs.

![The window for a new session](images/session-new.png)

1. Choose the agent and the account. Accounts you have used before are found by themselves.
2. Choose **Chat** or **Terminal**. If you are not sure, take the chat: you can change to the terminal later in the same conversation.
3. Press **Open**.

If a line says **not logged in**, press **Log in**. The agent asks for the login in a terminal in its usual way, and the session opens after it. If it says
**not installed**, **How to install** opens the page of the maker.

## 4. Send the first message

Write what you want and press `Enter`. `Shift` + `Enter` begins a new line.

- `@` finds a file of the project. You can also drop a file or paste a picture.
- `/` shows the commands of the agent.

A good first message: "Look through this project and tell me how it is built. Do not change anything."

## 5. Answer the agent

Before an action that needs your consent the agent shows a card with what exactly it wants to do:

- **Allow**: this time.
- **Always allow this**: the line below the buttons says what that covers.
- **Deny**: write beside it why, or what to do instead. The agent reads it.

Without your answer nothing happens. If you work in another tab meanwhile, a yellow sign on the project tells that somebody waits for you.

## 6. Look at what has changed

Press the branch sign in the toolbar at the left. **Changes** has the files the agent has changed, and **Show all** every edit, line by line. If you like the work, commit it right there, see [Git](git.md#commit).

## Now you can

- close the app whenever you like: projects, tabs and conversations come back at the next start;
- open a second tab with another agent, or under another account, in the same project;
- find any earlier conversation with the clock in the toolbar.

Next: [how the window is arranged](projects.md), or straight to the [good habits](good-habits.md).
