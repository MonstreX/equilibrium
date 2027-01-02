# Equilibrium

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/MonstreX/equilibrium/main/docs/images/logo-dark.svg">
  <img alt="" src="https://raw.githubusercontent.com/MonstreX/equilibrium/main/docs/images/logo-light.svg" width="264">
</picture>

A desktop app for Windows 11 and Linux that keeps projects, terminals, chats with coding agents and a browser in one window.
It starts the agents you have installed yourself: Claude Code, Codex, OpenCode and others that speak the Agent Client Protocol.

**Manual:** [English](https://github.com/MonstreX/equilibrium/blob/main/docs/manual/en/README.md) · [Русский](https://github.com/MonstreX/equilibrium/blob/main/docs/manual/ru/README.md). Begin with the [quick start](https://github.com/MonstreX/equilibrium/blob/main/docs/manual/en/quick-start.md).

![The window with projects, a chat and files](https://raw.githubusercontent.com/MonstreX/equilibrium/main/docs/manual/en/images/window.png)

This is an early version for testers. Expect defects, and please [report them](#reporting-a-defect).

## What it does

- **Projects** in a side panel, in groups, with a sign of what their agents are doing.
- **An account per project.** Different projects work under different accounts at the same time, each with its limits in view.
- **Chat and terminal are two views of one conversation**: go on in the other one whenever you like.
- **WSL side by side with Windows.** The project, its agent, git and servers may all live inside WSL.
- **Projects on a server over SSH.** Terminals, agents, files and the browser work there, and the agents go on when the connection breaks.
- **Everything comes back** after a restart: projects, tabs, terminals and conversations.
- **Git beside the chat**: commits, branches, the history and pull requests, with messages the agent can write.
- Past conversations with a search in their texts, files, a built-in browser that agents can use, themes, sounds.

The interface is in English and Russian.

## What you need

- Windows 11, or Linux with a desktop (tried on Debian 13 with GNOME).
- At least one agent, installed and logged in: [Claude Code](https://code.claude.com/docs/en/setup),
  [Codex](https://github.com/openai/codex) or [OpenCode](https://opencode.ai).
- [Git](https://git-scm.com), to see branches and changes.

## Installing

Everything is on the page of the [releases](https://github.com/MonstreX/equilibrium/releases). Nothing has to be built.

### Windows

Download `Equilibrium-…-windows-x64-setup.exe` and start it. It speaks English and Russian and needs no rights of an administrator. The app is in the Start menu then.
The program is not signed, so Windows may warn about an unknown publisher: "More info", then "Run anyway".

To remove it, open Settings → Apps → Installed apps in Windows. Your projects and settings stay unless you tick them there.

Without an installation: download `Equilibrium-…-windows-x64.zip`, unpack it into a folder that the app may change, to update itself, and start `EquilibriumStart.exe`: it shows at once that the app is on its way. To remove it, delete the folder.

### Debian and Ubuntu

Download `equilibrium_…_amd64.deb` and open it, or run `sudo apt install ./equilibrium_…_amd64.deb`. The app is in the menu then.
`sudo apt remove equilibrium` removes it.

### Other systems with Linux

Download `Equilibrium-…-linux-x64.tar.gz`, unpack it and start `equilibrium` in its folder.

### Updates

The app looks once a week whether there is a newer release and shows a dot on the button beside the settings. That button opens a window with what is
new; there you update, or postpone it. Nothing is downloaded or installed without your click. How often it looks, or never, is in Settings →
General. The package of Debian and Ubuntu asks for your password.

The build before stays beside the app as `Equilibrium.previous`. If the computer has lost its power in the middle of an update and the folder of the
app is gone, rename that one back.

### Your data

Your projects and settings are kept apart, in `%APPDATA%\Equilibrium` (on Linux in `~/.config/Equilibrium`); your conversations
belong to the agents and stay with them.

## Building it yourself

Only for those who want to change the app. You need Node.js 22.18 or newer, on Linux also the package `xvfb`.

```sh
npm ci
npm run package
```

This builds the app, tries it out of sight, installs it and makes shortcuts: on Windows in `%LOCALAPPDATA%\Programs\Equilibrium`,
on Linux in `~/.local/share/Equilibrium/app`. The same command updates it later, while the app is closed.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app from the sources, with data of its own |
| `npm test` | Unit tests |
| `npm run package -- --to <folder>` | Installs into another folder, without shortcuts |
| `npm run package -- --only-build` | Only builds it, into `dist/Equilibrium` |
| `npm run release` | Packs it for others: an installer and a zip on Windows, `.deb` and `.tar.gz` on Linux, and `whats-new.json` for the release |

## Privacy

The app has no server, no account and no telemetry. It asks GitHub for new versions and tells it nothing about you but what every request does, the
address of your connection; Settings → General switches this off. For your first server it downloads Node.js from nodejs.org.
Git talks to the server of a repository, and `gh` to GitHub, only when you ask for it in the panel of git, with the logins you have already. It does not read, copy or store passwords or tokens: you log in with the
agent itself. What you write goes to the agent you have chosen, under its own terms.

## Reporting a defect

Open an issue and tell what you did, what you expected and what happened. Please add:

- the version: the button "About" in the lower left corner opens the window about the app;
- your system, and the agent with its version;
- if the app failed, the end of `app.log` and `core.log`: that window also opens their folder. Read them before you
  send them, they may hold paths of your projects. Send nothing else from that folder.

## Licence

[MIT](LICENSE). Icons, sounds and libraries of others keep their own licences: a build has them all in
`THIRD-PARTY.txt`.

Equilibrium is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI or any other
maker of agents; their names belong to them.
