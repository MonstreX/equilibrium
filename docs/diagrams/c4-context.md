# C4 level 1 - System context: Equilibrium

> Architecture as code (Mermaid). Shows the system, its users and the external systems it talks to.
> Update it in the same change that adds or removes a user type or an external system.

```mermaid
C4Context
  title System context - Equilibrium
  Person(user, "Developer", "Works on several projects under different accounts")
  System(ade, "Equilibrium", "Projects, terminals, agent chats and a browser in one window")
  System_Ext(claude, "Claude Code", "Installed CLI on Windows, on Linux and in WSL, own login and conversations")
  System_Ext(codex, "Codex CLI", "Installed CLI on Windows, on Linux and in WSL, own login and conversations")
  System_Ext(others, "OpenCode and agents the user adds", "Installed programs that speak the Agent Client Protocol")
  System_Ext(wsl, "WSL 2", "Only on Windows: Linux systems with projects, shells and servers")
  System_Ext(servers, "Servers with Linux", "Projects, shells and agents of the user there; a core of the app works on them")
  System_Ext(git, "Git", "Branches, commits and diffs of a project")
  System_Ext(web, "Web sites and local servers", "Pages opened in the built-in browser")
  System_Ext(github, "Releases on GitHub", "New versions of the app with their descriptions")
  Rel(user, ade, "uses")
  Rel(ade, github, "looks for a newer version, downloads it after a click", "HTTPS")
  Rel(ade, claude, "starts, chats, reads limits", "stdio")
  Rel(ade, codex, "starts, chats, reads limits", "stdio")
  Rel(ade, others, "starts, chats", "stdio")
  Rel(ade, wsl, "runs shells and agents", "wsl.exe")
  Rel(ade, servers, "installs its core, works there", "SSH")
  Rel(ade, git, "reads, switches branches", "CLI")
  Rel(ade, web, "shows, lets the agent act", "HTTP")
```
