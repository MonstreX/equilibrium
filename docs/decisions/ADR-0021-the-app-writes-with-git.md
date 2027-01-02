# ADR-0021: The app writes with git

- Date: 2027-01-02
- Status: accepted (wanted by the user on 2027-01-01)

## Context
Until now the app only read from git, without taking its locks, and could go to another branch. Commits, pushes and pull requests were left to agents and terminals. Now they belong to the app (G6 to G14).
Agents work with git in the same repositories at the same time, and a command that goes wrong can destroy work.

## Decision
- The app calls the `git` of the environment of the project: in Windows, in WSL, on a server. No library: so the settings, hooks, signatures and logins of the user hold, and the result is the one of a terminal.
- **Programs of hooks, filters and logins** are found as in a terminal: in WSL what starts any goes through the login shell of the user, which takes about a second there. Ticks do without it, unless the repository has filters.
- **One way to write.** `src/main/git/write.ts` is the only module that changes a repository. In each repository one thing is done after another, in the order it was asked for. Reading goes on beside it and takes no lock (`call.ts`).
- **Locks of others are respected.** If another program holds the repository, the app tries again twice within two seconds and then says so. It never deletes a lock.
- **What is never done**, also not on a click: `--force` in any form, `--no-verify`, `reset --hard`, `clean`, deleting a branch, changing the settings of git or the identity.
- **Nothing is sent that was not shown.** Push and pull request get the number of the commit that the window has shown, and refuse if the branch has moved since.
- **Stopping.** Commands that ask a server or run hooks have no limit of time and can be stopped. They run as the programs of a tab do, so that what a hook has started ends with them. Everything else goes to its end:
  stopped in the middle, going to another branch would leave a mixture of two.
- **Logins.** git and ssh get a refusal instead of a question nobody would see (`GIT_TERMINAL_PROMPT`, `SSH_ASKPASS_REQUIRE`). Helpers that keep logins, agents of ssh and windows of other programs go on working.
  The app keeps no password and says how to log in once in a terminal.

## Alternatives
- A library such as `isomorphic-git` or `libgit2`: no hooks, no helpers for logins, and another behaviour than that of the user's own git.
- To let the agent do it all: every commit would cost of the limits, and nobody sees what is sent before it is.
- To ask for passwords in a window of the app, as for servers (ADR-0015): git has helpers for that, and a password the app does not see cannot leak from it.

## Consequences
- git 2.26 is needed for long lists of files. Older ones get a message.
- A program of a hook that outlives its command on purpose goes on, but not if the command was stopped.
- If a command is ended by force at the moment git writes its index, its lock stays. The message names the file, and the user decides.
