# Browser

[Contents](README.md) · Back: [Files and Git](files-and-git.md) · Next: [Projects on a server](servers.md)

A tab with a web page inside the project. Its main use: you and the agent look at the same page of your own site.

## Opening a page

- `+` → **Browser**, then type `localhost:3000` or any address.
- Or click an address of `localhost` in a chat or in the output of a terminal. Other links open in your usual browser.

`F5` loads the page anew, `F12` opens the developer tools. Every project has its own cookies and logins, apart from each other and from your usual browser.

## What the agent can do

Ask in plain words: "Open the page, press the button and tell me what the console says." The agent can open addresses, read the page, take pictures of it, click, type, scroll, run JavaScript, see the console and the network requests, and change the size of the
screen.

It works in the tab you see, and a line at the top says **An agent is using the browser**. **Take control** stops it at once, until your next message.

Claude Code and Codex have the browser in chats and in terminals, other agents only in chats.

## Show the agent an element

Instead of describing a place on the page, point at it:

1. Press **Choose an element for the chat**, the crosshair at the right of the address. The page stands still.
2. Click the element, write what is to be done with it and press `Enter`. An empty note is fine, too.
3. Choose more if you like: each one gets a number. The wheel moves the page.
4. **To the chat** leads to the field of the chat you saw last. The pictures and descriptions are there; add what you want and send it. `Esc` ends choosing.

**Picture of the page into the chat**, the camera beside it, takes the page as you see it. In the field of the chat you can [draw on it](chats.md#pictures-and-small-pages).

![A button of a page is chosen, with a note for the agent](images/element.png)

What is typed into fields of the page does not get into the description, but the picture shows what you see.

## Which sites it may use

- On `localhost` and `127.0.0.1` it works without asking: that is your own computer, or in a project on a server that [server](servers.md#what-is-different).
- For any other site it asks: **Allow until the end of the answer**, **Always in this project** or **Deny**. Until you answer, it learns only the name of the site.

What you have allowed for good stands in the menu of the project under **Name and icon…**, and can be taken back there.

> [!WARNING]
> On a site where you are logged in, the agent acts in your name. Allow such sites only for one answer, and not together with a permission mode that asks nothing.

You can switch off the access of the agents altogether: **Agents can use the built-in browser** in **Settings** → **Browser**. It holds for agents started after that.

## An example

1. Add the command "Server" with `npm run dev` ([how](terminals.md#commands-of-a-project)) and press **Run**.
2. Click `localhost:3000` in its output.
3. In a chat beside it: "The menu is not closed on small screens. Look at the page 400 pixels wide, find out why and repair it."
4. Watch the agent make the screen narrow, find the mistake, repair the code and try again.
