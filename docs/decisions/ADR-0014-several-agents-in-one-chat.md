# ADR-0014: Several agents in one chat

- Date: 2026-12-30
- Status: accepted by the user on 2026-12-30 as a part of the plan; how it is kept was explained on the same day

## Context
A chat was one conversation of one agent. Another agent could take the work over only in a new tab, by a file (`HANDOFF.md`). The user wants to go on
in the same chat, as in T3 Code. T3 Code keeps the history itself; this app reads it from the files of the agents and wants to keep it so: the
conversations stay usable in the agents themselves, and nothing is saved twice.

Another account of the same agent is no part of this: all accounts have the same conversations, so the same one goes on.

## Decision
**A chat is a chain of parts.** A part is the conversation of one agent: agent, number of the conversation, account, and the choices made for it (model,
effort, permissions). The last part is the one that goes on; it is the tab itself, as before. The older ones are in the tab as `before`.

**What is kept where**
- The words are only in the files of the agents, each part in that of its agent. The app writes nothing into them.
- The chain is in the state of the app: in the tab, and when the tab is closed or becomes a terminal, in the list `chains`. So it survives the end of the tab,
  of the app and of the computer. It holds numbers, no texts.
- Without the state of the app (lost, or another computer) the parts are ordinary conversations, each readable for itself. Nothing is lost but their connection.

**What the next agent gets.** With the next message the app makes a shortened history of what the chat has read so far, by `handoffText` as for the file: summary, tasks, the
first message, the newest ones, 60 000 letters at most. It goes to the agent together with the next message of the user, behind their words, between two marks
with a random number. Behind, because titles of conversations and commands are made of the beginning of the first message. Only this message carries it, and
until the agent has answered the history is still due: if it fails, the next message carries it again, with the same marks. The window shows it folded and never as words of the user; titles, search and previews leave
it out. No file is written, and the agent is not told to look anything up.

**Back to an agent** that was in the chat before: its own conversation goes on and gets only what was said since. The marks also cut its file into
pieces, so that each piece is shown in its place of the chain. If that conversation is gone, or the agent cannot go on with it, it begins a new one and gets the
history of the whole chat; the old part stays in the chain with a note.

**Reading.** Each part is read by the reader of its agent, the newest first and the older ones when the user scrolls up, as with one long conversation. Between
two parts stands a line that names who goes on. If a part cannot be read, a note stands in its place, and the others are shown.

**When.** At rest, or after the answer, or by stopping it, as with accounts. The agent before ends, and messages in the queue go to the next one. If the next
agent has got nothing yet and the user chooses again, it leaves no part behind.

**The list of conversations** shows a chain as one entry, by its last part. The others are hidden only as long as the last one is there;
a list of one agent only shows the part of this agent. Going on opens the
last part with the whole chain. Rename and archive are for the last part; deleting asks about the whole chain, and names how many conversations that are.

**The terminal** knows one agent only. A chat that moves there takes its last part, and the button says so. Back in a chat, the chain is there again. A chat whose
next agent has not got the history yet does not move.

## Alternatives
- One history of our own in the app, as T3 Code has it: everything twice, and what is done in a terminal would be missing in it.
- Writing the whole history into a new conversation file of the next agent: the formats are not public, and Codex and the agents of ACP offer no way to do it.
- The chain only in the open tab: simpler, but the chat would fall apart as soon as it is closed.
- Giving the whole history: uses up the context and the limits; in T3 Code one change read about 327 000 letters.

## Consequences
- The next agent knows less than the user sees. The window says so before the change.
- A command (`/compact`) as the first message goes without the history, because the agent would take it for a part of the command. The history follows with
  the next message.
- The part of an agent that has come back begins at the message with the marks, or at a command before it, which is known by its number. Agents of ACP give messages
  numbers of their own: after a restart such a command stands at the end of the older part of its agent.
- Outside of the app the first message of a part can be seen with the history in it.
- How real agents take such a message has to be tried by hand: tests use stand-ins.
