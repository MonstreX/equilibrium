# ADR-0008: Index of what was said, in SQLite and in a thread of its own

- Date: 2026-12-28
- Status: accepted (the user agreed to the plan of the search in the texts of messages)

## Context
The user looks for past conversations by words of their messages. The files of the agents are the only source: about 2 GB of
Claude and 8 GB of Codex (unpacked) on the computer of the user, so they cannot be read for every search. Parts of words and
Russian words have to be found in any case. A new library needs a good reason.

## Decision
- The texts are kept in `<data>/texts.db`, with `node:sqlite` and its full-text index FTS5 with the tokenizer `trigram`. Both are
  parts of Node, no package is added.
- `chat/text-index.ts` is the index, `agents/text-worker.ts` runs it in a thread, `chat/texts.ts` is what the core asks. The thread is
  started by the first question.
- What an agent writes into its files is turned into texts by one function for each agent: `agents/claude/said.ts`, `agents/codex/said.ts`.
- The index is a copy that can be built anew at any time. It is deleted if it is damaged, of another version, or not wanted.
- It is read only while the window with the list is open, in turns of about a second, so it can be paused after each of them.

## Alternatives
- Reading the files for every search, as `grep` does: more than a minute, most files of Codex are packed.
- An index in the memory: hundreds of megabytes for as long as the core runs, and built again after every start.
- The index in the thread of the core: measured, terminals and chats stood still for up to 0.9 s. With the thread it is 0.02 s.
- A process of its own: safer against a crash of SQLite, but one more program to start, to end and to look after. The core lives on
  if the thread ends with an error, and the next question starts another one.

## Consequences
- The first reading takes one to two minutes and the index about 200 MB; later only new parts of files are read. A packed file
  is read as a whole, once.
- The messages of the user lie in one more file, beside the other data of the app. The setting `searchTexts` deletes it.
- A deleted conversation is not found any more at once, and its texts are overwritten (`secure_delete` of SQLite). The parts of
  its words stay in the full-text index until SQLite puts that in order or the index is deleted. `secure-delete` of FTS5 would
  clear them too, but it took 20 s for a conversation of 3000 messages, and the list waits for it. The file of the
  conversation itself is only deleted as well, not overwritten.
- Words of one or two letters are not found by the index, only in titles, folders and branches.
- `node:sqlite` is still marked as experimental in the documentation of Node: an update of Electron has to pass
  `tests/chat/text-index.test.ts` and `tests/app/sessions.e2e.ts`.
