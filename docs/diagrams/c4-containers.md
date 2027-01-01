# C4 level 2 - Containers: Equilibrium

> Deployable or runnable units (apps, services, databases, engines, CLIs, workers) and how they communicate.
> Update it in the same change that adds, removes or rewires a container (enforced by a co-change rule).

The browser is divided between the main process, which has the pages, and the core, which has the agents (ADR-0004).

```mermaid
C4Container
  title Containers - Equilibrium
  Person(user, "Developer")
  System_Boundary(ade, "Equilibrium") {
    Container(window, "Window", "React, xterm.js", "Interface; no access to Node")
    Container(preload, "Preload", "Electron", "Narrow bridge with the allowed methods")
    Container(start, "Start program", "C#, only in Windows", "Shows the splash, lets Windows fetch the files of the app and starts it, ADR-0018")
    Container(main, "Main process", "Electron, TypeScript", "Window, dialogs, clipboard, pages of the browser, updates; starts the core")
    Container(core, "Core", "Node mode of Electron, TypeScript", "Projects, terminals, accounts, chats, git, browser tools and permissions; survives a failure of the main process, ADR-0003")
    Container(jobs, "Process keeper", "PowerShell; sh in Linux", "Ends the processes of every tab with the core: a job object in Windows (ADR-0002), the mark ADE_TAB in Linux (ADR-0010)")
    Container(bridge, "Tool bridge", "Node", "Gives agents in terminals the browser tools, and those in chats that cannot take them from the core also the tools to show pictures and pages, ADR-0019")
    Container(helper, "Update helper", "Node mode of a copy of the new version", "Exchanges the folder of the app after its end and starts it again, ADR-0013")
    ContainerDb(updates, "updates", "JSON", "The last check, the release that was found; the download and the helper for a while")
    ContainerDb(state, "state.json", "JSON", "Projects, tabs, accounts, settings, last limits; the state before it as a copy")
    ContainerDb(drafts, "drafts", "JSON", "Changed texts of files that are not saved yet, one file for a tab")
    ContainerDb(pictures, "pictures", "Files", "Copies of the pictures chats have shown from files, by conversation, ADR-0019")
    ContainerDb(listed, "sessions.json", "JSON", "The list of saved conversations as it was found last, only for showing")
    ContainerDb(texts, "texts.db", "SQLite, FTS5", "What was said in the saved conversations, for the search; can be built anew, ADR-0008")
  }
  System_Boundary(server, "A server with Linux, ADR-0015") {
    Container(relay, "Relay", "Node", "Finds or starts the core there; ends with the connection")
    Container(there, "Core on the server", "Node", "The same core with its own state, agents and shells; goes on without a connection")
  }
  System_Ext(agents, "claude, codex, opencode and others", "Windows, Linux or WSL")
  System_Ext(github, "Releases on GitHub", "New versions of the app")
  System_Ext(sites, "Web pages", "Local servers and sites")
  System_Ext(shells, "Shells", "PowerShell, cmd, Git Bash, WSL; those of the user on Linux")
  Rel(user, window, "uses")
  Rel(user, start, "opens by a shortcut")
  Rel(start, main, "starts, waits for its window")
  Rel(window, preload, "calls")
  Rel(preload, main, "invokes, receives events", "Electron IPC")
  Rel(main, sites, "shows", "HTTP")
  Rel(main, core, "starts, passes calls of the window, receives events", "named pipe; abstract socket on Linux")
  Rel(core, main, "orders actions of agents in a page, gets a report", "named pipe; abstract socket on Linux")
  Rel(main, relay, "installs the core, passes calls, receives events", "JSON lines through ssh")
  Rel(relay, there, "passes messages on", "abstract socket")
  Rel(main, updates, "reads, writes")
  Rel(main, github, "looks for a newer version, downloads it", "HTTPS")
  Rel(main, helper, "starts at its end", "arguments")
  Rel(core, state, "reads, writes")
  Rel(core, drafts, "reads, writes")
  Rel(core, pictures, "reads, writes")
  Rel(core, listed, "reads, writes")
  Rel(core, texts, "reads, writes", "in a thread of its own")
  Rel(core, jobs, "adds and stops tabs, asks for their processes", "stdio")
  Rel(core, agents, "chats", "JSON over stdio")
  Rel(core, agents, "reads saved and open conversations", "files in the profiles")
  Rel(core, shells, "runs", "ConPTY; pty on Linux")
  Rel(agents, core, "tell context and limits from a terminal", "status file of the tab")
  Rel(agents, bridge, "starts", "MCP over stdio")
  Rel(bridge, core, "forwards, with the key of its tab and its tools", "named pipe; abstract socket on Linux")
```
