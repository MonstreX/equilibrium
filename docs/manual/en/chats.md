# Chats

[Contents](README.md) · Back: [The window and projects](projects.md) · Next: [Conversations](conversations.md)

A chat is a view of an agent that is installed on your computer. It reads the same rules (`CLAUDE.md`, `AGENTS.md`), skills and servers (MCP) as in the terminal.

## Writing a message

| You want | How |
|---|---|
| Send | `Enter` |
| A new line | `Shift` + `Enter` |
| Name a file | `@` and a part of its name, or drop it from the file tree |
| Show a picture | `Ctrl` + `V`, or drop it |
| A command or a skill | `/` at the beginning |
| Take a message you sent before | `↑` in the empty field |
| Quote the answer | Select a part of it and press **Quote** |
| Put the text aside | `Ctrl` + `S`; the same key takes it back |

If you would rather send with `Ctrl` + `Enter`, change **Send messages with** in **Settings** → **Chat**.

Putting aside helps when you are in the middle of a long message and have to ask something short first. There is one such place for every chat, and it is
kept after a restart.

## While the agent works

At the end of the conversation stands **Working** with the time since your message. When the answer is there, a line such as "Worked for 1m 27s · 12:04" stays below it; a click on it hides the actions of this answer and shows them again. Finished actions fold into one line, for example "12 actions: 9 commands, 2 edits, 1 read". A click opens
it, another one opens a single action with its output or its edit.

What the agent tells you between its actions stands there as text. Its thoughts are folded into the line **Thinking**. To leave them out, switch off **Settings** → **Chat** → **Show thinking**.

- **Stop**: `Esc` or the red button. The conversation stays, you can go on from there.
- A message sent now reaches Claude Code and Codex at their next step, as soon as the running command has ended. So you can correct the agent on its way.
  For the others it waits until the answer ends, and so do commands. The button for sending tells what will happen.
- If messages are to wait, set **A message while the agent works** to **Waits for the end of the answer**. **Send now** at a waiting message sends it into
  the answer after all.
- A message that the agent has not taken yet stands in the input field, or above it as soon as you write on. **Change** gives it back to you.
- A question beside the work: `/btw what is done so far?` The answer comes in a panel of its own, the work goes on, and the conversation stays clean. Works
  with Claude Code and Codex.

## Permissions

How much the agent may do without asking is chosen below the input field, beside the model. The names are those of the agent itself:

| Claude Code | Meaning |
|---|---|
| **Ask permissions** | Asks before edits and commands |
| **Accept edits** | Edits files by itself, asks before other actions |
| **Plan** | Only reads and makes a plan. Changes nothing until you agree |
| **Auto** | Decides itself when to ask |
| **Bypass permissions** | Asks nothing |

| Codex | Meaning |
|---|---|
| **As in Codex settings** | What your own settings of Codex say |
| **Read only** | Changes nothing without asking |
| **Workspace write** | Writes only inside of the project |
| **Full access** | Asks nothing |

The last mode of each table lets the agent change any files and run any commands. The app asks you before it is switched on, and it holds only for this chat. With what a new
chat begins is set in **Settings** → **Agents and accounts**, at the agent, under **New chats**.

You can switch on **Full access** of Codex while it works: a question that waits for your permission is allowed at once. Questions about something else, for example which of two ways to take, still come. If you
go back to a stricter mode, Codex follows it from your next message on.

> [!TIP]
> If you press **Always allow this** for the few harmless commands you see again and again (tests, the linter), the questions that are left are worth reading.

## Agent, account and model

One button below the input field names all of them. It opens the choice:

![The choice of the agent, the account and the model](images/chooser.png)

At the left are the agents with their accounts and what is left of their limits, at the right the models and the efforts of the present agent. The star marks what the agent
would take by itself.

Another account takes over with one click, and the conversation is the same. While the agent works, you choose between **After this answer** and
**Stop and switch**.

Another agent can take over the same chat, for example Codex after Claude Code. Your next message brings it a shortened record of what was said, 60,000 characters
at most. You go on seeing everything. If the first agent comes back later, it remembers its own part and is told only the rest.

> [!NOTE]
> The next agent gets a short record, not the whole memory. For a big piece of work a [handover by a file](conversations.md#handing-work-over) is often better: you can read it and
> correct it before the agent begins.

## Pictures and small pages

Screenshots and other pictures an agent looks at stand small below its action. A click shows one large. A picture the agent has made, for example a chart in a file, stands in the answer itself. The app keeps
a copy of it, so it is still there when the file has changed or is gone.

A diagram the agent writes as `mermaid` code is drawn as a diagram. The buttons above it show the code, copy it or open the diagram large. If there is a mistake in it, you see the code.

To show the agent a place in a picture, draw on it: press **Mark the picture**, the pencil beside a picture in the input field, or the button of the same name under a picture you have opened large. There are arrows, frames, a pencil, texts and numbers. **Done** puts the marked picture into the field. The original stays as it was.

![Marks on a picture of a page](images/marks.png)

A picture from the web is not loaded by itself, because its server would learn that you read the chat. You see the name of the site and load the picture with a click.

An agent can also show a small page with scripts in the chat: a chart, a diagram, a sketch of an interface, a table to sort. Just ask: "Show me in the chat how the size of the build has changed." The page runs in a closed
frame. It has no network, sees no files and does not reach the app. Out of sight it is stopped, and it begins anew when you come back to it. What you type goes into the page only after
a click into it. A page that keeps taking the keys is stopped; **Start again** gives it another chance.

**Open in a tab** above the page opens it in a tab of its own, as large as the tab. It stays there until you close it, also when the conversation is deleted.

If you do not want that, switch off **Agents show pictures and pages in chats** in **Settings** → **Agents and accounts**. In a terminal there is none of this.

## The panels above the input field

- **Tasks**: the list the agent keeps for itself. It folds into the line with the present task.
- **In the background**: subagents and commands that go on after the answer. Each can be stopped. Closing the tab asks first, because it ends them.
- `/status`: version, session, account, model and servers. `/usage`: limits, context and tokens. `Esc` closes them.
- `/compact`: the agent shortens the conversation to a summary. That frees the context, and the next steps use up less of the limits. Written during the work, it waits for its end.

## Finding something

`Ctrl` + `F` searches in the open conversation, `F3` goes to the next match. Only the loaded part is searched: older messages come when you scroll up. To search in
all conversations at once, see [Conversations](conversations.md#searching-by-what-was-said).

Point at a message, yours or the agent's: below it come the day, the time and the button to copy it.

## The look of a chat

**Settings** → **Chat** → **Chat style** changes the open chat at once:

- **Your messages**, their look and colour: at the right, at the left or over the whole width; a block, a block with a strip, a bubble, or only coloured text.
- **Around opened actions**: a line at the left, a thin frame, nothing, or cards.
- **Part with the input field**: a footer over the whole width, or a block with a frame.
- **Limits and context of the open tab**: bars with or without names, or only numbers, in the middle of the status bar; or in the chat.
- **Colors of the text**: headings, bold words, code and lists in colours of their own, as in a terminal, or **One color**.
- **While the agent works**: **Line with the time** at the end of the conversation, or **Sign at the left** of what the agent does now.
- **Sign of work**: **Squares**, **Ring** or **Running balls**. It is the same in chats and at the icons of projects.
- **Width of the chat**: a slider from a little narrower than usual up to 90 % of the window.
- **Time and the button to copy**, **Distances**, **Text**, and where **A message that is not sent yet** stands.

## From the chat to the terminal and back

The button at the right end of the tabs reads **Continue in a terminal** or **Continue in a chat**. It is the same conversation: what you say in one view is there
in the other. It is open in one place at a time, so the two never get in each other's way.

The terminal is useful for commands of the agent that need its own screen, the chat for everything you want to read, copy and look up.
