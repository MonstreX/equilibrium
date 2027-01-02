# ADR-0019: Pictures in chats, and pages of agents in a closed frame

- Date: 2027-01-01
- Status: accepted (asked for by the user on 2027-01-01: pictures of results, pictures of files, small pages with scripts)

## Context
A chat showed the pictures of the user, but of those of an agent only the word "image". An agent could not show a chart or a diagram at all, except as a file to be opened elsewhere. The conversation belongs to
the agent and is never changed by the app, and nothing an agent writes has run in the window until now.

## Decision
**Pictures of results** stay where they are, in the conversation of the agent. The core tells the window only how many there are. The window asks for each when it comes into sight, and gets a `data:` address. So
a long conversation with many screenshots opens as quickly as before.

**Pictures an answer names by a file** (`![words](chart.png)`) are read from the disk when the answer is complete, and a copy is kept in `pictures` in the data of the app, by conversation:
- The file may change or go; the chat goes on showing what the agent meant. A copy is never replaced. The files of the agent are only read.
- A copy is known by the number of the message and the path. Some agents number their messages anew after a restart; then it is known by the words of the message, the path and its place among those with the same words, counted from the last one.
  Only what was said in a chat of the app has such a place: a message with the same words and the same path that was written in a terminal meanwhile makes the older pictures move by one.
- It goes with the conversation when that is deleted. One copy has at most 10 MB, all together 500 MB; then the oldest go. Without a copy the picture is shown from its file, if that is still there.

**Pictures of the web** are loaded only by a click, by the app and without cookies: an address could tell others that and when the chat is read.

**Two tools for agents in chats**, `show_picture` and `show_page`, are in a server of their own, `ade-chat`, with a few lines of instructions. It takes the way of the browser tools (ADR-0004): inside of the process for
Claude Code, through the bridge with a key of its own for the others. They change nothing, so they are marked as reading only. Terminals do not get them, as they cannot show any of it. What was shown is in the call of the tool, and so in the conversation
of the agent: it is there again after a restart without anything of our own. Only `show_picture` needs the copy, and its answer has the number of that.

**A page runs in a closed frame.** No layer relies on another one:

| Layer | Against |
|---|---|
| `<iframe sandbox="allow-scripts">`, without `allow-same-origin` | the app, its storage, other frames, windows, forms, downloads |
| An address of our own, `equilibrium-frame://<number>/`, with a policy that allows no address at all | the network: requests, pictures, frames, sockets |
| The session of the window cancels every request to a foreign address | the same, if the policy had a gap |
| The app refuses every navigation of a frame | telling something by the address it goes to |
| The preload script takes WebRTC out of the frames | connections that no policy covers |
| The policy asks for Trusted Types, and the preload script refuses every `javascript:` address by them | a frame where the preload script does not run |
| The session of the window has a proxy where nothing listens, and WebRTC may not go around a proxy. What the app itself loads has a session of its own. Only the words for the spelling still come this way, from `*.gvt1.com` | connections, if one of the two before had a gap |
| No names are looked up in advance | telling something by the names asked of the DNS |

The page comes into the frame by one message of the window, no other sender is taken, and is written there by the frame itself, so the window still writes no foreign HTML into itself, and the rule `no-raw-html` stays as it is. Every page has a number of its own in its address and so a process of its own: an endless
script holds up neither the window nor another page.

- A page runs only while it is in sight, and begins anew after that. The process of one with an endless script may go on for some seconds until the browser ends it.
- It cannot take the keys: what is typed into the message field stays there. The frame gets them by a click, of which the preload script tells and not the page, or by `Tab`. Before that the usual ways to the focus do nothing in it; a page that finds
  another one is sent back, and stopped at the third time with a button to start it again.
- In a tab of its own (kind `page`) the page runs in the same frame. Its text is then kept as `pages/<name>.html` in the data folder, named by what is in it, as long as there is such a tab: the conversation may be
  deleted, or its agent not be able to tell it. What is in no tab is deleted when tabs are closed and at the start. Version 0.4.0 shows nothing in such a tab and loses nothing, so the format of the state stays.
- The setting "Agents show pictures and pages in chats" (on by default) takes the tools away, and shown pages become plain cards. Pictures of results and files do not depend on it.

## What was measured
In Electron 45.8.2, with servers of the test that note whatever arrives: the policy and the sandbox alone let out names to the DNS (`dns-prefetch`, and those of TURN servers) and a connection to a TURN server over TCP. With
all layers nothing arrived. `inert` and the policy of permissions did not keep a page from taking the keys; only the script in the frame together with the window does. Giving the keys back alone is not enough: a page that tries
every 60 ms catches some of them in between. `tests/app/pictures.e2e.ts` repeats all this with the built app.

## Alternatives
- HTML in the text of an answer: it would run without a word of the agent that it means to show something, and needs a filter that has to know every trick.
- A page in the built-in browser: a process and a tab of its own, always above the interface, not inside of the conversation. It is still right for what needs the network.
- `srcdoc` or `data:` instead of an address of our own: such a frame takes over the policy of the window, which would have to allow scripts in the text.
- To keep pages and pictures of results ourselves: the conversation of the agent has them already.
- To load pictures of the web by themselves, as browsers do: see above.
- Libraries for charts inside of the frame: more code to keep up to date; agents draw with SVG and canvas. Diagrams written as code are another matter, see ADR-0020, which also lets the window learn how high the content of a frame is.

## Consequences
- A page cannot load a library from the web. The agent is told so and writes everything into the page.
- A gap in Chromium that leads out of a sandboxed process would lead out of this frame, too. That holds for every page of the built-in browser as well.
- The window may load nothing from the web. Whatever it needs from there has to come through the app.
- Agents that take no tools still have the pictures of files.
- Pages and copies of a server stay on the server (ADR-0015); what comes from there has to be a `data:` address.
- A page is as long in the context of the agent as its text.
