# Good habits

[Contents](README.md) · Back: [Projects on a server](servers.md) · Next: [How it works](how-it-works.md)

None of this is required. These are the ways of working the app was built for.

## One piece of work, one session

A session remembers everything that was said, and everything takes room in the context. When the magenta bar comes near its end, the agent begins to forget. So:

- begin a new session for new work, also in the same project;
- write down what always holds in `CLAUDE.md` or `AGENTS.md` and not in every first message;
- give a session a name with **Rename…** if you will need it again.

Nothing is lost by this: the search finds every old conversation by its words.

## First a plan, then the work

For anything bigger than a small repair let the agent read and plan first: **Plan** in Claude Code, **Read only** in Codex. Read the plan, correct it, and only then let it write. A mistake in a plan costs one message, a mistake in the code
costs a review.

## Commit before the agent begins

Then git shows exactly what the agent has done, and there is always a way back. Ask it for small steps and commit after each good one: in the panel [Git](git.md#commit) this takes a few clicks, and the star there has the agent write the message.

## Permissions: as few questions as possible, but not none

1. Begin with **Ask permissions**.
2. Press **Always allow this** for what is harmless and comes often: tests, the linter, reading.
3. When you trust the way it works, take **Accept edits** and review the result in git.
4. Keep the mode without questions for places where nothing can break, such as a container or a copy of the project.

## Several agents at once

- Different projects: without any limits. The signs in the list tell you who waits.
- One project, different parts: fine, if they do not touch the same files. Say in the message which folder is whose.
- One project, the same files: do not. They overwrite each other's work. Let one write and the other one only read, for example for a review.

Notifications help here: switch on **Windows notification when an agent asks** in **Settings** → **Notifications**, and work in other windows in peace.

## A second opinion

Let one agent write and another one review: when Claude Code is done, choose Codex in the same chat and ask "Look at the changes and find mistakes". It gets a record of the conversation, so you need not explain the work again.

## Use the limits well

- Look at the bars before you begin something big. If the green one is near its end, start under another account right away.
- Choose a smaller model or a lower effort for simple work.
- A handover file written by the app uses no limits, one written by the agent does.

## Keep projects light

- Put the server and the tests into **Project commands…** once, and everybody in the project, you and the agent, sees their output in a tab.
- Make projects inactive that rest. They use nothing and are back with one click.
- Projects with files inside WSL should be added as projects of that WSL system, not by a path such as `\\wsl.localhost\…`: agents, git and searches are faster there.
