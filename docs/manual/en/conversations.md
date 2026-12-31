# Conversations

[Contents](README.md) · Back: [Chats](chats.md) · Next: [Accounts and limits](accounts.md)

Everything you have said to an agent is kept by the agent on your disk, also what you did outside of this app. Equilibrium finds it, shows it and lets you go on.

## Where the list is

- The clock in the toolbar: **Conversations of all projects**.
- **Session with an agent…** → **Resume**: those of this project.
- `/resume` in a chat: the chosen conversation takes the place of the chat.
- A project without tabs shows its last ones right away.

![The list of conversations](images/sessions.png)

Every row has the title, the project, the folder, the branch and the time.

## Going on

Point at a row, and its buttons appear:

- **Chat** or **Terminal** goes on with the conversation right there. The view it had last is marked.
- **Show the tab** stands at one that is open already. The app never opens it twice.
- The magnifier shows it only for reading. No agent is started and no limits are used, so this is the way to look something up.

If you want another account, click the row beside its buttons and choose the account below the list. If the folder is no project yet, the app offers to add it.

## Searching by what was said

The search looks at the title, the folder and the branch, and at the words of the messages. Below a match stands a quote with the found words.

- Three letters of a word are enough. Several words have to be in one message.
- Commands of the agent and the output of programs are not searched.
- The first time the messages are read into an index on this computer; until then not all words are found, and the list says so.

The index can be built anew or switched off with **Search past conversations by what was said in them** in **Settings** → **Chat**.

The systems stand above the list with a tick for each. WSL systems that do not run are not started only for the search: press the sign beside the name if you need one. Those you never
want to see are hidden in **Settings** → **Terminal** → **WSL systems in the “+” menu**.

## Keeping order

The menu of a row (three dots) has:

- **Rename…**: the name is that of the agent itself, so you see it in its own list, too.
- **Put into the archive**: it leaves the list and can be brought back. Tick **Archive** above the list to see it.
- **Delete…**: for good, for all accounts of the agent.
- **Copy its number**: for `claude --resume` or `codex resume` in any terminal.

What an agent does not offer is missing in its menu: conversations of OpenCode can only be deleted.

## Handing work over

**Hand over to another agent…** makes the file `HANDOFF.md` in the folder of the project, and a new chat begins with the request to read it. The old conversation stays as it is. You choose who
writes the file:

| Who writes | What you get | When |
|---|---|---|
| The app | A shortened record of the conversation, at once and without using limits | The limit is used up, or the conversation is short |
| The agent | A thought-out summary: goal, state, decisions, dead ends, next steps | Big work, and the agent has limits left |

In **What matters next (optional)** say where the work goes on. The request stands in the input field of the new chat and is not sent by itself: read the file first and correct it if needed.

### Handover or another agent in the same chat?

- The same chat ([how](chats.md#agent-account-and-model)): quick, for a second opinion or when a limit has run out in the middle.
- A handover: for a new part of the work, for another project, or when you want to see what the next agent will know.
