# How it works

[Contents](README.md) · Back: [Good habits](good-habits.md) · Next: [Settings and keys](settings.md)

You can work without knowing this. It helps to understand why the app behaves as it does.

## Two parts

The app consists of a window and a background process. The background process runs the terminals and the agents, the window only shows them. That is why:

- if the window crashes, it opens again, and your agents have not noticed anything;
- if the whole app crashes, agents and terminals go on for another half an hour after their last work, and the next start joins them;
- if you close the app in the ordinary way, everything is ended properly.

For [projects on a server](servers.md) the background process runs there, and the window reaches it over SSH. So the agents on a server go on when the connection breaks or the app is closed.

## The app starts your agents, it does not replace them

A chat is the agent `claude` or `codex` from your computer, started in the folder of the project. So your rules, skills, servers (MCP) and settings hold as in the terminal, and a new version of an agent works here as soon as you have installed it. The
conversation is a file of the agent. The app reads it to show it.

What follows from this:

- a conversation begun in any terminal can go on here, and the other way round;
- one conversation is open in one place at a time. Two programs that write into one conversation would spoil it, so the app moves it from the chat to the terminal and back, and does not open it twice;
- if you remove the app, your conversations stay.

## Accounts

Every account has a folder of its own with the login. The conversations of a project are shared between these folders by links, so an account can be changed in the middle of a conversation. That is also the reason for the question about
[merging](accounts.md#why-the-app-may-ask-to-merge-conversations).

## What comes back

| Comes back | How |
|---|---|
| Projects, groups, tabs, their order, the arrangement of the window | As it was |
| Terminals | A new shell in the folder where you were. The former output is not kept |
| Chats | When you open the tab, the agent goes on with its conversation |
| Agents in terminals | They go on by themselves, or wait for `Enter`, as you have set it |
| Commands of a project | The tab is there, the command waits for **Run** |
| Texts you have not sent, edits you have not saved | As they were |

An answer that was cut off does not go on by itself: write "go on".

## Where things are

| What | Where |
|---|---|
| Projects, tabs, settings, themes, the index of the search | `%APPDATA%\Equilibrium`, on Linux `~/.config/Equilibrium` |
| Logs | There too: `app.log` and `core.log` |
| Copies of pictures that chats have shown from files | There too: `pictures`, 500 MB at most |
| Conversations, logins and settings of the agents | In the folders of the agents: `~/.claude`, `~/.codex` and those of your other accounts |
| The part of the app on a server | There, in `~/.equilibrium` |
| Former folders after a merge of conversations | In the folder of the account: `backups/ade` |

## What goes out of your computer

- What you write goes to the agent, and the agent sends it to its maker, as it does without this app.
- The app asks GitHub for new versions: once a week, or as often as you have chosen. For your first server it downloads Node.js from nodejs.org. Nothing about you is told.
- Git talks to the server of your repository only when you fetch, pull or push, and GitHub is asked about pull requests only in their window. Both use the logins you have there already.
- A picture from the web is loaded in a chat only by your click.
- There is no server of ours, no account and no statistics.

## Updates

The app only tells that there is a new version. **Update** downloads it and checks that it has arrived whole. It gets into its place with **Restart now** or when you close the app the next time. The version before is kept beside it, in the folder
`Equilibrium.previous`. Afterwards everything opens as after any restart.
