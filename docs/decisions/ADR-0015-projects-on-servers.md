# ADR-0015: Projects on a server over SSH

- Date: 2026-12-31
- Status: accepted by the user on 2026-12-31 as a part of the plan; built in stages, `PROGRESS.md` says how far it is

## Context
Projects can lie on this computer or in WSL. Those who work on a server have only a terminal with `ssh` in it: no chat, no accounts, no files, no changes, and everything ends
with the connection. Claude Desktop, Codex and T3 Code open folders of a server. Claude Desktop runs a helper there and lets the work go on after a cut
(https://code.claude.com/docs/en/desktop-ssh.md), Codex starts its own server by the login shell (https://learn.chatgpt.com/docs/remote-connections), T3 Code also shows
the pages of the server (https://github.com/pingdotgg/t3code).

The core works on Linux by itself, and the window talks to it over one stream of messages (ADR-0003). An agent has to survive a broken connection, as it survives the end of the
window today.

## Decision
**The whole core runs on the server**: the same build as here, with its own state: projects, tabs, accounts, drafts, the index of the conversations. A broken connection is for
it what a crashed window is: the agents go on, and the window gets everything again when it is back. The agents, logins and conversations are those the user has on the server.

**The connection is one process of `ssh` for each server**, in Windows that of the system: with the one of Git every key waits for 16 ms. So keys, `~/.ssh/config`, agents for keys, jump hosts and
known servers work as the user has them. No port is opened on the server.

**A relay on the server** (`relay.ts`), started by `ssh`, finds the running core or starts one, and passes the messages on through its input and output. It ends with the connection, the core does not.

**Setting up.** The app sends its core and Node.js into `~/.equilibrium`, without administrator rights, over the connection that becomes the relay afterwards. Node.js is loaded once by this computer from
nodejs.org and compared with the checksum in the code, so the server needs no internet for it. Agents are not installed.

**The address** is a name of `~/.ssh/config`, `user@host`, `user@host:port`, or a whole command such as `ssh -p 2222 -i ~/.ssh/key user@host`. Of a command only `-p`, `-i` and `-l` are taken over. Any other option is
refused with the advice to put it into `~/.ssh/config`: some options of `ssh` start programs. The login is automatic, by a key file, or by a password. Passwords and phrases are asked for in a window of the app
(`SSH_ASKPASS`) and never stored; so is the question whether an unknown server is the right one. A changed key of a server is refused.

**Names.** For the window the environment of such a project is `ssh:<id of the server>`; for the core on the server it is `linux`. The process with the window translates at the border, field by field. So
accounts, systems, conversations and limits, which are kept by the environment, never mix between two computers. The core here refuses such an environment, and so does the start of
programs: a call that went the wrong way fails instead of doing its work on the wrong computer.

**Every call has its way in one table** that the compiler checks: to the core that owns the project, tab, account or environment, to all, or only to that of this computer. A new call without a way does not compile.

**What stays here:** settings (sent to every core), the list of servers, groups and order of the projects, and the last known looks of the projects of a server, so that they are shown without a connection too.

**Without a connection** the user can still change the looks and commands of a project, take it out of the list, put it aside or bring it back. The core here does that to its list at once and keeps it as a wish (`wishes` in the state), which holds against
what the server tells until the server has done it; the last wish for a project counts. That the user has disconnected a server is kept, too (`disconnected`). The app connects by itself only servers with an active
project that the user has not disconnected.

**A server is trusted less than the own core.** What it sends is checked for form, size and owner. It reaches neither clipboard, files, programs nor settings of this computer.

**During a cut** the window keeps what it has shown, says that the connection is being restored and takes no input for it. After the return every terminal and chat is read anew, because the core forgets a window
that has gone. A message whose call was cut off comes back into the field only if the chat does not have it. What is typed meanwhile is kept on this computer. A line that carries nothing any more tells nobody of
it: both sides say a word every 5 seconds and give the connection up after 30 seconds of silence. After this computer has slept the app asks at once.

**Without a window** the core on a server goes on while an agent or a command works, and for a day after that; here it is half an hour. That end is an ordinary one. A setting stops everything with the app instead.
Where the system ends all programs with the login (`KillUserProcesses` of systemd) the core is started apart from it (`systemd-run --user --scope`); that needs `loginctl enable-linger`, and the user is told so.

**Work is never ended without a question.** If something works in a core of another build, the new one waits until it has finished, or until the user wants to end it. Whether something works is told by `getTabStates`,
so this call has to stay as it is in every version. `STATE_FORMAT` stands in the state and goes up when an older version would lose something in it: that one refuses to work with the state and leaves it as it is.

**A server has one window at a time.** The last one gets it, and the one before says so and does not take it back by itself. If the same server is in the list under two names, it is recognized by its projects,
and only the first name keeps it.

**The browser** of such a project looks from the server: all its pages go through the same `ssh` (`-D`, a SOCKS proxy on 127.0.0.1), so `localhost:3000` is the port of the server. The port is another one with
every connection. Without a connection the proxy of the project leads nowhere: a page fails, and never shows the `localhost` of this computer instead. Agents on the server use the browser as those here do. Their orders are
checked for form, and a server reaches only the tabs of its own projects. Which sites an agent may use is decided by the core on the server, where the permissions of the project are.

**A login through the browser.** Codex on a server logs in with a code, as its usual page gives the answer to port 1455 of the computer the browser is on. Not every account accepts a code, so the user can choose the
usual login instead: then port 1455 of this computer, on 127.0.0.1 only, leads to the same port there through the SOCKS proxy that is there anyway. Only that press of a button opens it, never a word of the server, and it
is closed with the end of the login.

In the code a server is a `machine`: "server" has another meaning there.

## Alternatives
- The core stays here and only runs commands over `ssh`, as with `wsl.exe`: less to install, but terminals and agents would end with the connection, and every look at files or git would be a new process over
  the network.
- A thin helper on the server, the state here: every place that reads files would need a second way, and an agent cannot be joined in the middle of its protocol.
- A library for SSH in the app: it would handle keys and passwords itself, and `~/.ssh/config`, agents for keys and jump hosts would have to be built again.
- A port of the core in the network: needs rules of the firewall, certificates and a login of its own.
- `tmux` on the server: keeps terminals only, no chats, and has to be installed.
- The environment stays `linux` and the server stands beside it: every place that keeps something by the environment would have to remember the second part.

## Consequences
- The server needs Linux on x64 or arm64 with glibc 2.28 or later. The app says so before it copies anything.
- The package grows by the archive of the core, about 6 MB.
- After an update of the app the core of every server is replaced, too: conversations go on, programs in terminals end.
- Conversations are not handed over between computers, logins are not copied, and files of a server do not open in programs of this computer.
- Who controls a server also controls what is open in the browser of its projects, with the logins there. Each project has cookies of its own, so nothing else is within reach.
- While a server is connected, every program of this computer can use the SOCKS port. The same is true of the forwarded ports of VS Code.
- A new function has to work on a server, too. The table of the ways makes the compiler ask, and the tests on the stand run with the others: an own `sshd` without administrator rights and a line that can be slowed down, frozen and cut.
