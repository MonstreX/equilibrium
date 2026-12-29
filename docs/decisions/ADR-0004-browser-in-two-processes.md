# ADR-0004: The browser is divided between the app and the core

- Status: accepted
- Date: 2026-12-26

## Context
Agents live in the core and survive a failure of the window (ADR-0003). A page of the built-in browser can only live in
the process with the window: Electron draws it there. The tools of an agent need both, and an agent in a terminal, also
one inside WSL, must reach them from a program of its own.

## Decision
- `src/main/pages` in the process with the window has the pages: loading, their place in the window, and the actions of an
  agent through the DevTools protocol. It knows nothing about agents and permissions, except the sites an order may touch
  and the tabs that are in use.
- `src/main/browser` in the core has the agents: the tools, whose turn it is, which tab is meant, which sites are allowed.
  It sends plain orders over the pipe of ADR-0003 and gets a report for each. A lost window ends the open orders with an
  error; everything else goes on.
- The core checks a site before an action and after it. The app compares it once more at the moment of the action, because
  the page may have moved while the user was reading the question. It also looks for frames of other sites under the point,
  the focus or the picture of an action, and answers with the site to ask about instead of acting.
- An order can be cancelled: when the user takes the control, when the answer ends, and when the agent stops waiting. The
  app checks that before every step. After it, and before another page is opened, a script that hangs is ended; a page that
  hung before the protocol came to it cannot be reached, so its process is ended instead.
- The hold on a page ends with the answer of the agent. Until then message boxes of a page nobody looks at are answered by
  the app. Electron has no public way to answer them before it shows them on the screen, so `pages/page.ts` takes the place
  of its listener for the internal event `-run-dialog` and passes on what belongs to the user.
- Agents in terminals start `resources/browser/bridge.cjs` with the program of the app in Node mode. It joins their MCP
  over stdio to a named pipe of the core. The key of the tab is in a file, so it is neither in the list of processes nor
  in the environment. The wrappers in `resources/shell` add the options, so agents typed by hand get the browser too.

## Alternatives
- Everything in the process with the window: a failure of the window would take the server of the tools away from every
  running agent.
- A local port with a key instead of a pipe: any program and any web page could try to reach it.
- Tools written into the settings of the agents: the app does not change the user's profiles.

## Consequences
- An action in the browser is not repeated after a failure of the window: nobody knows how far it got.
- The option for Codex must pass unchanged through PowerShell, cmd and bash. A path with a sign that means something there
  leaves Codex in terminals without the browser, and the app says so; chats are not affected.
- `-run-dialog` may change with a new version of Electron. Without its listener boxes are refused, so nothing hangs, and
  `tests/app/browser-control.e2e.ts` fails.
