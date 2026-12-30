# ADR-0009: Agents as modules with capabilities

- Date: 2026-12-28
- Status: accepted by the user on 2026-12-28

## Context
Chats already have one contract (`ChatProvider`, `ChatAgent`, `SessionKeeper` in `chat/agent.ts`). Everything else that differs
between Claude and Codex is spread over the app, counted in the code on 2026-12-28:
- 18 conditions with the name of an agent in 12 files, five of them in the window;
- the name of an agent is written in five places (`ipc/agent-commands.ts`, `env/find.ts`, `renderer/accounts.ts`,
  `ProviderIcon.tsx`, `shared/texts/names.ts`);
- tables by agent: `AGENTS`, `LAYOUTS` of the profiles, `READERS` of the limits, `SAID` of the index of texts, the start of
  a program in `env/find.ts`, the enum in `ipc/schemas.ts`;
- the scripts for the shells (`ade.bash`, `ade.ps1`, `cmd/claude.cmd`, `cmd/codex.cmd`) know both agents by name.
A third agent would have to be added in all of these places.

## Decision
- **Description**: `src/shared/agents/<id>.ts` is plain data for the core and the window: id, name, long name, modes, the variable
  and the folder of a profile, capabilities. Menus, filters, settings and the check of the calls are built from the list.
  `ProviderId` comes from this list. Texts stay in the dictionaries, icons in the window, both are found by the id.
- **Module**: `src/main/agents/<id>/` with one `index.ts` that puts the parts together. Required: finding the program and starting it in
  a terminal. Optional: chat, saved conversations with their texts, accounts, limits, what an agent in a terminal tells.
- **Direction**: `agents` depends on `chat`, `accounts`, `env`, `store`, `shared`. These do not know `agents`: they keep their own
  contracts and get the parts from `core.ts`. So there is no cycle, and a feature cannot reach for one certain agent.
- **The thread with the index** cannot be given functions. It imports `agents/said.ts`, a list of only these functions, so that
  no SDK gets into it.
- **Capabilities instead of names**: a module has `accounts` (with limits) or not, and a terminal has `records`,
  `findShown`, `teller` or not. What the window has to know without the module is in the description: `profile`, `takesDuringWork`,
  `keeps` (rename, archive, remove), `sideCommands`, `resumesInTerminal`, `takesNumber`. The tests of the contract compare both. Models,
  efforts, modes and their names come from the running agent, and what it cannot do it refuses in words. Without a capability there is no button. Outside of its own folder nobody asks for the
  name of an agent.
- **Shell scripts** know both agents by name for now: what they do differs for each. With the first agent that needs a profile or options
  there, they get the list of agents with their variables from the run folder of the tab, as they get the profiles today.
- **Switched off** in the settings, an agent is not in the menus. Its tabs, accounts and conversations stay and come back with it.
  An id the app does not know is kept in the state in the same way and never stops the start.
- **Other agents** come through one common module for the Agent Client Protocol (ACP), attached by a setting: name, command and, if it is
  another one, the command in a terminal. Variables wait until somebody needs them.
  ACP is only one way to fill the contract, for the chat and what belongs to it. A module of a certain agent can take the chat from it
  and add its own parts, such as limits or accounts. Claude and Codex keep their direct connections.
- **The third agent is OpenCode**, chosen by the user as a free one: official `opencode acp`, open source, free models. Which of its
  models are free changes often, and some use what is sent to improve themselves, so the app names no model itself.
- **One set of tests** for the contract runs for every module, with a stand-in for the program.

## Alternatives
- Modules that are loaded from outside: a stable public interface and trust in foreign code, for an app with one user.
- Everything through ACP, also Claude and Codex: accounts, limits, side questions, tasks and the archive are not in the protocol
  (it has the filling of the context and the cost of a conversation, if the agent tells them).
- Leave it: two agents work, but each new one costs changes in more than 20 files.

## Consequences
- The first step moves code and changes nothing the user sees; the tests of today must pass, with other paths only.
- The rule `provider-sdk-in-chat` allows the SDK of Claude only in `src/main/chat`. It has to allow `src/main/agents/claude`
  instead, and the check of names is a new rule. They are now `provider-sdk-in-agent` and
  `agents-by-capability`.
- In ACP listing and resuming conversations are optional, and version 2 is still a draft. A conversation is therefore shown as far as the
  agent declares it, and nothing depends on it. Without files there is no search in its texts.
