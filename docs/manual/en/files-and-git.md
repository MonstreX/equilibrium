# Files and Git

[Contents](README.md) · Back: [Terminals](terminals.md) · Next: [Browser](browser.md)

Two buttons of the toolbar show the panel at the right: the folder for the files, the branch for git.

## Files

- The tree leaves out what `.gitignore` names. The colour of a name shows its state in git: new, modified, deleted.
- A click opens a file in a tab: code with colours, pictures as pictures, Markdown formatted, with a switch to its source.
- **Open file…** in the `+` menu finds a file by a part of its name or path. This is the quickest way in a big project.
- Drag a file into a chat to name it to the agent, or into a terminal to type its path.

The buttons above an open file lead out of the app: **Open in editor** and **Show in Explorer**. Which program that is, is chosen in **Settings** → **Files and git** → **Program for “Open in editor”**.

### Small edits

**Edit** (the pencil) turns the view into a simple editor with the keys of VS Code; `Ctrl` + `S` saves. It is made for a word or a line, not in place of your editor.

If another program or an agent has changed the file meanwhile, the app says so before it writes, and you decide. What you have not saved is kept after a restart. Files over 1 MB and those that are not in UTF-8 can only be read.

## Git

- The tab **Changes** has the files that differ from the last commit, as a tree or as a list. A click on a name shows the difference, **Show all** shows all of them in one tab.
- The tab **Commits** has the history with the lines of the branches. A commit in bold is on no server yet. A click shows its whole message and its files below the list; a click on a file shows the difference. The button beside the search field
  adds **Commits of all branches**. The search looks through the whole history for a text, an author or the beginning of a number. A click with the right button offers **New branch from here…** and **Copy the number**.
- The branch stands at the top. A click shows all branches as a tree: those **On this computer** and those of the server. Type a part of a name to find one. A branch of the server begins here with the same name, and
  **New branch…** begins one at the last commit.
- If git refuses to switch because of uncommitted changes, you see its message; nothing is forced. If an agent works in the project, the app warns you first: the files would change under its hands.

One or two columns are chosen above the changes.

### Commit

1. Tick the files that go into the commit: one by one, a whole folder, or all of them at the top. A half filled box means that only a part of it is ticked. It is the same as `git add`, so you also see what an agent has ticked.
2. Write what is done.
3. Press **Commit** or `Ctrl` + `Enter`. **Commit and Push** then shows the commits that would go to the server.

The star in the corner of the field has the agent write the message, a title and a short list of the changes: that of the chat you used last in this project, as it knows what was done. Its conversation stays as it is. Read the message before the commit; `Ctrl` + `Z` brings back what you had typed.
It costs a little of the limits, so it never happens by itself. Of files that may hold passwords or keys, such as `.env`, the agent gets only the names.

The message stays until the commit is made, also after a restart. If a hook of the repository refuses, you see all it says.

With **Amend the last commit** the ticked files and the message go into the last commit instead of a new one. That is only possible as long as no server has it.

### Fetch, Pull and Push

Three buttons beside the branch work with the server:

- **Fetch** asks what is new there. Your files stay as they are.
- **Pull** takes the new commits. It only goes forward: if you and the server both have commits the other one does not have, nothing changes, and the app says what to do.
- **Push** first shows the commits that would go and where. Only these are sent, also if an agent commits meanwhile. The app never forces anything on the server.

The numbers on the buttons tell how many commits wait. What takes long can be stopped with **Stop**.

The app keeps no passwords of git: it uses the login git has already. If there is none, it says so; log in once in a terminal, for example with `git fetch`.

### Merge, Stash and Undo

The button **⋯** beside them has all actions. One that is not possible now is grey, and says why when the mouse rests on it.

- **Merge…** brings the commits of another branch into the current one. If both have changed the same lines, the files stand under **Conflicts** at the top of the changes. Solve them in your editor or ask the agent, tick them, and press **Commit**.
  **Abort merge** makes the files what they were before.
- **Stash…** takes all changes out of the files, new files too, and keeps them. **Stash pop** puts the newest ones back. If they do not fit any more, they stay kept, and the app says so.
- **Undo last commit** takes the commit away and leaves its changes ticked; its message is in the field again. That is only possible as long as no server has it.

### Pull request

**Pull request…** is in the menu **⋯** and in the window of a Push. It shows everything before anything goes: the branch it goes into, the commits, the files with their differences, and what is not committed and stays here.
Commits in bold are not on the server yet. The title and the description come from your commits; change them, or let the agent write both with the star.

Three buttons send something, and nothing goes without them:

- **Push** sends only the commits.
- **Pull request** makes only the pull request, for the commits the server has already.
- **Push + Pull request** does both.

If anything has changed since you opened the window, for example by a commit of an agent, nothing is sent. The window shows what is new, and you press the button again.

The pull request is made by the program `gh` of GitHub, with its own login (`gh auth login` in a terminal). Without it the page of GitHub opens with the same words. On other servers the page opens whose address the server tells after the Push.

In the status line below stand the branch, the number of changed files and how many commits wait to be pushed or pulled. The second number is as old as your last **Fetch**.

## A good way to review an agent's work

1. Commit before the agent begins. Then the changes are exactly its work.
2. When it is done, click the numbers at the top right of the window, for example `+225 −54`.
3. Read the difference in **Show all**.
4. If something is wrong, name the file with `@` in the chat and say what has to be different.
