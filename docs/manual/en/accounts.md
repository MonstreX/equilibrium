# Accounts and limits

[Contents](README.md) · Back: [Conversations](conversations.md) · Next: [Terminals](terminals.md)

There is no "current account" for the whole app. Every session has its own, so a project of your company and one of your own can work side by side.

## How accounts work

An account is a folder in which the agent keeps its login: `~/.claude` or `~/.codex` for the main one, `~/.claude-name` for the others. The app makes this folder and tells the agent to use it. The
login itself is done by the agent in its usual way. The app does not read, copy or store passwords or tokens.

Logins in Windows, inside WSL and on a [server](servers.md) are different ones, also for the same account.

## Adding an account

Either in **Settings** → **Agents and accounts** → **Add…**, or right in the window of a new session with **Add an account…**

1. Choose the agent and the system, and give the account a name, such as "work".
2. **Add and log in** opens the login of the agent.
3. When it is done, the account is in every list.

**Find existing** looks for logins you made before. Your common rules and skills are connected to a new account by themselves.

![Agents and accounts in the settings](images/accounts.png)

Every account has a sign of letters and a colour. Change them here if two look alike.

## Changing the account

- In a chat: the button below the input field. The conversation goes on from the same place.
- In a terminal with an agent: the button at the right of the tabs, with the name of the agent.
- For an old conversation: the list below the conversations.

Other tabs do not notice it. Ordinary terminals and the commands in them go on.

### Why the app may ask to merge conversations

So that a conversation can go on under any account, the accounts of one agent share the conversations of a project. If both already have their own, the app asks once: it says how many files will be
merged and where the former folder is kept as a whole. Nothing is deleted.

## The bars

| Bar | What it shows |
|---|---|
| Green | The limit of five hours |
| Blue | The limit of the week |
| Magenta | The context: how much of its memory for this conversation the agent has filled |

- Below the picture of a project the two bars of the limits appear when one of them reaches 50 %. They belong to all agents that are open in the project; of several accounts the fullest counts.
- From 75 % the colour changes to yellow, from 90 % to red.
- Pale bars are older than a quarter of an hour. The app asks for new numbers of open agents about every five minutes, **Refresh limits** in the choice below the input field at once.
- The hint of the bars says when each limit is reset and under which account you work.

Limits are known for Claude Code and Codex. For the open chat or terminal all three bars stand in the middle of the status bar. They can also stand in the list of projects and on tabs: that is chosen in **Settings** → **Agents and accounts** → **Show limits and context**.

The context is not a limit, but it uses them up: with every step the agent reads all of it again. So the fuller it is, the quicker the limits go. Near its end the agent shortens the conversation by itself and forgets details then. With Claude Code that end is usually near 400,000 tokens, also for models with a larger window; `/autocompact` changes it. You can do it earlier with `/compact`, and for new work a new session is better than a full one.

## When a limit is used up

The chat shows a card with the time of the reset and your other accounts with what is left of their limits.

1. **Continue as** another account: the conversation moves there. Then **Go on** lets the agent take up the work where the limit has stopped it, or write something else.
2. Another agent that is ready: **Go on** is there, too. It gets a shortened record of the conversation with that message or with your own.
3. Or wait until the reset. The conversation stays where it is.

## Other agents

OpenCode is known to the app. Any other program that speaks the Agent Client Protocol is added in **Settings** → **Agents and accounts** → **Add…** → **Another agent**: a name and the command
that starts it, for example `gemini --acp`. Its models and modes it tells itself. The app does not know its accounts and limits: log in with the agent itself.

An agent you do not use disappears from the menus when you take the tick from **Offer in menus and lists**. Its tabs and conversations stay.
